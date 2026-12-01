# vleo-abep-sim: every target runs inside the pinned Docker image
# (docker/Dockerfile), so the host only needs Docker and GNU Make.

SHELL := /bin/bash

# Image tag = hash of the Dockerfile, so editing it forces a rebuild.
IMAGE_HASH := $(shell sha256sum docker/Dockerfile | cut -c1-12)
IMAGE      := vleo-abep-sim-dev:$(IMAGE_HASH)
STAMP      := build/.image-$(IMAGE_HASH)

# Run as the host user so files created in the bind mount belong to you.
# safe.directory: the repo is owned by the host uid, not by the container user.
DOCKER_RUN := docker run --rm -u $(shell id -u):$(shell id -g) \
              -e GIT_CONFIG_COUNT=1 -e GIT_CONFIG_KEY_0=safe.directory -e GIT_CONFIG_VALUE_0=/work \
              -v $(CURDIR):/work -w /work
DOCKER_TTY := $(shell [ -t 0 ] && echo -it)

FW_BUILD   := build/fw
FW_VERSION  = $(shell git describe --always --dirty 2>/dev/null || echo unknown)
FW_BUILD_ID = $(shell h=$$(git rev-parse --short=8 HEAD 2>/dev/null) && echo 0x$$h || echo 0)
FW_TEST_BUILD := build/fw-test
WEB_FW_DIR := web/public/fw

.PHONY: image fw fw-test vectors vectors-check bootrom bootrom-check notices notices-check objects-check dist-check deploy deploy-dry-run web-deps web-dev web-build web-test browser-check demo-gif check clean

image: $(STAMP)

$(STAMP): docker/Dockerfile
	docker build -t $(IMAGE) docker/
	@mkdir -p build && rm -f build/.image-* && touch $@

## Firmware -----------------------------------------------------------------

fw: $(STAMP)
	$(DOCKER_RUN) $(IMAGE) bash -c '\
	  cmake -S fw -B $(FW_BUILD) -G Ninja -DFW_VERSION=$(FW_VERSION) -DFW_BUILD_ID=$(FW_BUILD_ID) && \
	  ninja -C $(FW_BUILD) && \
	  arm-none-eabi-size $(FW_BUILD)/vleo_fw.elf'
	@mkdir -p $(WEB_FW_DIR)
	cp $(FW_BUILD)/vleo_fw.bin $(WEB_FW_DIR)/firmware.bin

# Host unit tests (Unity): app/ and services/ built with the host gcc, no Pico SDK.
fw-test: $(STAMP)
	$(DOCKER_RUN) $(IMAGE) bash -c '\
	  cmake -S fw/tests -B $(FW_TEST_BUILD) -G Ninja && \
	  ninja -C $(FW_TEST_BUILD) && \
	  ctest --test-dir $(FW_TEST_BUILD) --output-on-failure'

## Golden vectors (docs/icd-tmtc.md §12) ----------------------------------

# Regenerate shared/vectors/*.json from the independent reference script.
vectors: $(STAMP)
	$(DOCKER_RUN) $(IMAGE) python3 tools/vectors/make_vectors.py

# The committed vectors match the generator, and both the C and the TS suites
# checked every one of them (GV-3). Needs fw-test and web-test to have run.
vectors-check: $(STAMP)
	$(DOCKER_RUN) $(IMAGE) bash -c '\
	  python3 tools/vectors/make_vectors.py --check && \
	  python3 tools/vectors/check_coverage.py'

## Boot ROM stub, for the emulator only (docs/decisions/0003-bootrom-stub.md) --

# Assemble web/bootrom/bootrom.S and generate web/src/emu/bootrom.ts.
bootrom: $(STAMP)
	$(DOCKER_RUN) $(IMAGE) python3 tools/bootrom/make_bootrom.py

# The committed web/src/emu/bootrom.ts matches its source.
bootrom-check: $(STAMP)
	$(DOCKER_RUN) $(IMAGE) python3 tools/bootrom/make_bootrom.py --check

## Licenses (docs/third-party.md) ------------------------------------------

# Generate web/public/THIRD-PARTY-NOTICES.txt from the pinned dependencies.
notices: web-deps
	$(DOCKER_RUN) $(IMAGE) python3 tools/notices/make_notices.py

# The committed notices match the pinned dependencies.
notices-check: web-deps
	$(DOCKER_RUN) $(IMAGE) python3 tools/notices/make_notices.py --check

# All third-party code linked into the firmware has been reviewed. Needs fw to have run.
objects-check: $(STAMP)
	$(DOCKER_RUN) $(IMAGE) bash -c 'set -o pipefail; \
	  size=$$(arm-none-eabi-size $(FW_BUILD)/vleo_fw.elf | awk "NR == 2 { print \$$4 }") && \
	  python3 tools/notices/check_objects.py $(FW_BUILD)/vleo_fw.elf.map "$$size"'

# The built site is ready to publish. Needs web-build to have run.
dist-check: $(STAMP)
	$(DOCKER_RUN) $(IMAGE) python3 tools/check-dist/check_dist.py web/dist

# Vite copies web/public/ to the site, so the license is served from there.
web/public/LICENSE.txt: LICENSE
	@mkdir -p $(@D)
	cp LICENSE $@

## Web ----------------------------------------------------------------------

web/node_modules/.package-lock.json: web/package-lock.json | $(STAMP)
	$(DOCKER_RUN) -w /work/web $(IMAGE) npm ci

web-deps: $(STAMP) web/node_modules/.package-lock.json

web-dev: web-deps web/public/LICENSE.txt
	$(DOCKER_RUN) $(DOCKER_TTY) -p 5173:5173 -w /work/web $(IMAGE) npx vite --host 0.0.0.0 --port 5173 --strictPort

web-build: web-deps web/public/LICENSE.txt
	$(DOCKER_RUN) -w /work/web $(IMAGE) npm run build

web-test: web-deps
	$(DOCKER_RUN) -w /work/web $(IMAGE) npm test

## Manual checks (not part of `check`) --------------------------------------

# Headless Chrome and Firefox on the host drive the built app (web/dist).
# BROWSERS=chrome|firefox|all, APP_BASE=/some/path/ to serve the same build from a sub-folder
BROWSERS ?= all
APP_BASE ?= /
browser-check: fw web-build
	IMAGE=$(IMAGE) APP_BASE=$(APP_BASE) tools/browser-check/run.sh $(BROWSERS)

## Deploy (docs/publishing.md) -------------------------------------------

# Where to copy web/dist, for example user@server:/path/to/site. Set it in deploy.mk, which
# git ignores, or in the environment, so that it stays out of the repository.
-include deploy.mk
DEPLOY_TARGET ?=

# No --delete: a wrong target cannot erase other files. Old scripts and style sheets stay on
# the server, because their names contain a hash.
DEPLOY_RSYNC := rsync -rtz --chmod=D755,F644 --itemize-changes

# make runs these lines in order and stops at the first one that fails.
deploy:
	@test -n "$(DEPLOY_TARGET)" || { echo "DEPLOY_TARGET is not set (docs/publishing.md)" >&2; exit 2; }
	$(MAKE) check
	$(DEPLOY_RSYNC) -- web/dist/ "$(DEPLOY_TARGET)"

# Show what deploy would copy from the current web/dist, without copying anything.
deploy-dry-run:
	@test -n "$(DEPLOY_TARGET)" || { echo "DEPLOY_TARGET is not set (docs/publishing.md)" >&2; exit 2; }
	$(MAKE) dist-check
	$(DEPLOY_RSYNC) --dry-run -- web/dist/ "$(DEPLOY_TARGET)"

# Record docs/media/demo.gif. Needs Google Chrome and Pillow on the host.
# The firmware version it shows is "demo", because a commit hash would go out of date.
demo-gif: FW_VERSION = demo
demo-gif: fw web-build
	python3 tools/demo-gif/record.py $(IMAGE)

## Aggregate ----------------------------------------------------------------

# web-test boots the real firmware, so it needs fw first.
check: bootrom-check fw fw-test
	$(MAKE) objects-check
	$(MAKE) notices-check
	$(MAKE) web-test
	$(MAKE) vectors-check
	$(MAKE) web-build
	$(MAKE) dist-check

clean:
	rm -rf build web/dist $(WEB_FW_DIR)
