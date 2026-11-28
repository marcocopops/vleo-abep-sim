#!/usr/bin/env node
// Turns shared/vectors/*.json into a C header for the Unity golden-vector test
// (fw/tests/unit/test_golden_vectors.c), so the C suite reads the same files as
// the TypeScript suite and no vector is ever copied by hand (ICD §12, GV-3).
//
// It fails on any unknown kind, field or error name, so a new kind of vector
// cannot be silently skipped by the C side.
//
// Usage: node tools/vectors/to-c-header.mjs <vectors dir> <output .h>

import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const [, , vectorsDir, outPath] = process.argv;
if (!vectorsDir || !outPath) {
  console.error('usage: to-c-header.mjs <vectors dir> <output .h>');
  process.exit(2);
}

const FIELDS = {
  crc: ['id', 'kind', 'source', 'input', 'crc'],
  cobs: ['id', 'kind', 'source', 'decoded', 'encoded'],
  cobs_error: ['id', 'kind', 'source', 'encoded', 'error'],
  packet: ['id', 'kind', 'source', 'fields', 'packet', 'frame'],
  frame_error: ['id', 'kind', 'source', 'frame', 'accept_apid', 'error'],
  stream: ['id', 'kind', 'source', 'input', 'events'],
};
const PACKET_FIELDS = ['type', 'apid', 'seq_count', 'service', 'subtype', 'time_ms', 'data'];
const COBS_ERRORS = { empty: 'COBS_ERR_EMPTY', zero_byte: 'COBS_ERR_ZERO_BYTE', truncated: 'COBS_ERR_TRUNCATED' };
const FRAME_ERRORS = {
  cobs: 'PKT_ERR_COBS', too_long: 'PKT_ERR_TOO_LONG', too_short: 'PKT_ERR_TOO_SHORT',
  length: 'PKT_ERR_LENGTH', crc: 'PKT_ERR_CRC', header: 'PKT_ERR_HEADER', apid: 'PKT_ERR_APID',
};

function fail(msg) {
  console.error(`to-c-header: ${msg}`);
  process.exit(1);
}

function checkKeys(obj, allowed, where) {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) fail(`${where}: unknown field "${k}"`);
  }
}

let n = 0;
const decls = [];
function bytes(hex, where) {
  if (typeof hex !== 'string' || !/^([0-9A-F]{2})*$/.test(hex)) fail(`${where}: bad hex`);
  const name = `gv_b${n++}`;
  const items = hex.match(/../g) ?? [];
  // A zero-length array is not valid C: keep one dummy byte, the length says 0.
  const body = items.length ? items.map((b) => `0x${b}`).join(', ') : '0x00';
  decls.push(`static const uint8_t ${name}[] = { ${body} };`);
  return `${name}, ${items.length}u`;
}

const str = (s) => JSON.stringify(s); // a JSON string literal is a valid C string literal here
const tables = { crc: [], cobs: [], cobs_error: [], packet: [], frame_error: [], stream: [] };

const files = readdirSync(vectorsDir).filter((f) => f.endsWith('.json')).sort();
if (files.length === 0) fail(`no vector files in ${vectorsDir}`);
for (const file of files) {
  const doc = JSON.parse(readFileSync(join(vectorsDir, file), 'utf8'));
  checkKeys(doc, ['description', 'generated_by', 'vectors'], file);
  for (const v of doc.vectors) {
    const where = `${file}:${v.id}`;
    if (!(v.kind in FIELDS)) fail(`${where}: unknown kind "${v.kind}"`);
    checkKeys(v, FIELDS[v.kind], where);
    switch (v.kind) {
      case 'crc':
        tables.crc.push(`{ ${str(v.id)}, ${bytes(v.input, where)}, 0x${v.crc}u }`);
        break;
      case 'cobs':
        tables.cobs.push(`{ ${str(v.id)}, ${bytes(v.decoded, where)}, ${bytes(v.encoded, where)} }`);
        break;
      case 'cobs_error':
        if (!(v.error in COBS_ERRORS)) fail(`${where}: unknown error "${v.error}"`);
        tables.cobs_error.push(`{ ${str(v.id)}, ${bytes(v.encoded, where)}, ${COBS_ERRORS[v.error]} }`);
        break;
      case 'packet': {
        const f = v.fields;
        checkKeys(f, PACKET_FIELDS, where);
        if (f.type !== 'TC' && f.type !== 'TM') fail(`${where}: bad type`);
        const type = f.type === 'TC' ? 'PKT_TYPE_TC' : 'PKT_TYPE_TM';
        tables.packet.push(
          `{ ${str(v.id)}, ${type}, ${f.apid}u, ${f.seq_count}u, ${f.service}u, ${f.subtype}u, ` +
            `${f.time_ms ?? 0}u, ${bytes(f.data, where)}, ${bytes(v.packet, where)}, ${bytes(v.frame, where)} }`,
        );
        break;
      }
      case 'frame_error':
        if (!(v.error in FRAME_ERRORS)) fail(`${where}: unknown error "${v.error}"`);
        tables.frame_error.push(
          `{ ${str(v.id)}, ${bytes(v.frame, where)}, ${v.accept_apid}u, ${FRAME_ERRORS[v.error]} }`,
        );
        break;
      case 'stream': {
        const events = v.events.map((e, i) => {
          checkKeys(e, ['frame', 'overflow'], `${where} event ${i}`);
          if (e.overflow === true) return '{ DEFRAMER_OVERFLOW, NULL, 0u }';
          if (typeof e.frame === 'string') return `{ DEFRAMER_FRAME, ${bytes(e.frame, where)} }`;
          return fail(`${where} event ${i}: needs "frame" or "overflow": true`);
        });
        const evName = `gv_ev${n++}`;
        decls.push(`static const gv_event_t ${evName}[] = { ${events.join(', ') || '{ DEFRAMER_NONE, NULL, 0u }'} };`);
        tables.stream.push(`{ ${str(v.id)}, ${bytes(v.input, where)}, ${evName}, ${events.length}u }`);
        break;
      }
    }
  }
}

const table = (type, name, rows) =>
  `static const ${type} ${name}[] = {\n    ${rows.join(',\n    ')}\n};\n#define ${name}_COUNT ${rows.length}u\n`;

const out = `/* Generated by tools/vectors/to-c-header.mjs from shared/vectors/. Do not edit. */
#ifndef GOLDEN_VECTORS_H
#define GOLDEN_VECTORS_H

#include <stddef.h>
#include <stdint.h>

#include "services/cobs.h"
#include "services/deframer.h"
#include "services/packet.h"

typedef struct { const char *id; const uint8_t *input; size_t input_len; uint16_t crc; } gv_crc_t;
typedef struct { const char *id; const uint8_t *decoded; size_t decoded_len;
                 const uint8_t *encoded; size_t encoded_len; } gv_cobs_t;
typedef struct { const char *id; const uint8_t *encoded; size_t encoded_len; cobs_status_t error; } gv_cobs_error_t;
typedef struct { const char *id; pkt_type_t type; uint16_t apid; uint16_t seq_count; uint8_t service;
                 uint8_t subtype; uint32_t time_ms; const uint8_t *data; size_t data_len;
                 const uint8_t *packet; size_t packet_len; const uint8_t *frame; size_t frame_len; } gv_packet_t;
typedef struct { const char *id; const uint8_t *frame; size_t frame_len; uint16_t accept_apid;
                 pkt_status_t error; } gv_frame_error_t;
typedef struct { deframer_event_t event; const uint8_t *frame; size_t frame_len; } gv_event_t;
typedef struct { const char *id; const uint8_t *input; size_t input_len; const gv_event_t *events;
                 size_t event_count; } gv_stream_t;

${decls.join('\n')}

${table('gv_crc_t', 'GV_CRC', tables.crc)}
${table('gv_cobs_t', 'GV_COBS', tables.cobs)}
${table('gv_cobs_error_t', 'GV_COBS_ERROR', tables.cobs_error)}
${table('gv_packet_t', 'GV_PACKET', tables.packet)}
${table('gv_frame_error_t', 'GV_FRAME_ERROR', tables.frame_error)}
${table('gv_stream_t', 'GV_STREAM', tables.stream)}
#endif
`;

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, out);
