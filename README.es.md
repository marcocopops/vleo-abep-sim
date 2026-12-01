# vleo-abep-sim

*[English version](README.md)*

> **Borrador:** esta traducción la ha preparado Claude y **está pendiente de validación por Marc-Antoine**.
> Si hay diferencias, prevalece la versión en inglés.

Simulación interactiva, en el navegador, de un satélite pequeño en órbita terrestre
muy baja (VLEO). Un propulsor eléctrico atmosférico (ABEP) lo mantiene en órbita usando
el aire tenue que lo rodea, en lugar de llevar propelente a bordo. El controlador del satélite es
**firmware real en C para la Raspberry Pi Pico (RP2040)**, compilado con el Pico SDK y
ejecutado en el navegador por el emulador [rp2040js](https://github.com/wokwi/rp2040js).
Se comunica con dispositivos virtuales por I2C y SPI emulados, y con tierra por UART.

![El satélite mantiene su altitud en modo NOMINAL. Después, el sensor de densidad deja de responder: el firmware notifica el fallo, pasa a modo SAFE y el empuje se detiene. Tras reparar el sensor, un telecomando devuelve el satélite al modo NOMINAL.](docs/media/demo.gif)

*Grabado en la página real y a su velocidad real: fallo del sensor, paso a modo SAFE y regreso a
NOMINAL mediante un telecomando.*

> **Nota de transparencia:** la física es un modelo de juguete, simplificado y que no está a escala, y los
> dispositivos son inventados. El protocolo se inspira en CCSDS y PUS, pero no cumple esos estándares. La
> parte real son el firmware, sus drivers y el protocolo. Todavía no se han ejecutado en una Pico real.

## Qué se puede hacer

- Enviar telecomandos y ver decodificada la telemetría del firmware.
- Iniciar una tormenta solar, obstruir la toma de aire, o averiar el sensor o la unidad del propulsor.
- Ver cómo reacciona el firmware: eventos, cambios de modo, empuje y altitud.

Un fallo del sensor o de la unidad del propulsor hace que el firmware pase a modo SAFE (sin empuje). Para
volver a NOMINAL hace falta un telecomando. Si la toma de aire está obstruida, el firmware solo lo notifica,
porque algo de empuje es mejor que nada. Ante algunos problemas, como un sensor
con ruido, no reacciona.

## Qué demuestra

| Tema | Dónde |
|---|---|
| Firmware en C organizado por capas y sin memoria dinámica | [`fw/src/`](fw/src), [`docs/architecture.md`](docs/architecture.md) |
| Drivers I2C y SPI escritos a partir de hojas de datos | [`fw/src/drivers/`](fw/src/drivers), [`docs/devices/`](docs/devices) |
| Un protocolo con tramas: COBS, CRC-16, telecomandos y telemetría | [`docs/icd-tmtc.md`](docs/icd-tmtc.md) |
| Control en lazo cerrado, modos de operación y detección de fallos | [`fw/src/app/`](fw/src/app), [`docs/physics.md`](docs/physics.md) |
| Requisitos vinculados a sus pruebas | [`docs/requirements.md`](docs/requirements.md), [`docs/verification.md`](docs/verification.md) |
| Un sustituto mínimo de la ROM de arranque en ensamblador Thumb, solo para el emulador | [`web/bootrom/`](web/bootrom), [ADR 0003](docs/decisions/0003-bootrom-stub.md) |

La documentación técnica está en inglés.

## Cómo funciona

Un Web Worker ejecuta el emulador con el firmware y los dispositivos virtuales conectados a sus buses. La
página ejecuta la física, el segmento de tierra y la visualización. La física proporciona la densidad al
sensor, el firmware calcula el empuje a partir de esa medida, y el empuje real de la unidad del
propulsor vuelve a la física. La órbita avanza 90 veces más rápido que el firmware, así que una órbita dura
aproximadamente un minuto.

Más detalles en [`docs/architecture.md`](docs/architecture.md).

## Compilación y pruebas

Se necesitan Docker, GNU Make y Git. Las herramientas de compilación, el Pico SDK y Node.js están en la
imagen de Docker del proyecto, con versiones fijadas.

```sh
make image     # crea la imagen de Docker (grande: unos 2,4 GB)
make fw        # compila el firmware y lo copia en web/public/fw/
make web-dev   # servidor de desarrollo en http://localhost:5173
make check     # todas las comprobaciones automáticas, igual que en CI
```

`make check` compila el firmware y el sitio, y comprueba el sustituto de la ROM de arranque, las licencias y
el sitio generado. También ejecuta:

- las pruebas unitarias en C en el ordenador, con AddressSanitizer y UBSan
- las pruebas web, incluidas pruebas de sistema que ejecutan el **firmware real** en el emulador
- los mismos ejemplos del protocolo (vectores de referencia) con el código en C y en TypeScript

Herramientas manuales, que además necesitan programas instalados en el ordenador: `make browser-check` y
`make demo-gif` (véase [`tools/`](tools/README.md)).

## Estado y limitaciones

Los hitos M0 a M5 están terminados: el enlace con tierra, el sensor, la física, el control en lazo cerrado
y la gestión de fallos. El M6 (acabado y despliegue) está en curso. Después están previstos la potencia
eléctrica y los eclipses, el GNSS y el mantenimiento de altitud, un watchdog y las pruebas en una Pico
real. El plan está en [`CLAUDE.md`](CLAUDE.md).

Las limitaciones conocidas están en los documentos y en [`DEVLOG.md`](DEVLOG.md). Por ejemplo:

- La ley de control compensa la resistencia aerodinámica estimada, pero no recupera la altitud perdida.
- Los tiempos de los buses I2C y SPI no se emulan.
- No se ha probado cómo se recupera un bus I2C real después de un fallo.

## Acerca del proyecto

Proyecto personal de portafolio de Marc-Antoine Meunier, ingeniero de software embebido, desarrollado de
forma abierta con Claude Code. Marc-Antoine es responsable de los requisitos, las interfaces y las
decisiones de diseño. Claude propone e implementa. [`CLAUDE.md`](CLAUDE.md) explica cómo trabajan juntos.

## Licencia

[MIT](LICENSE), © 2026 Marc-Antoine Meunier. Los componentes de terceros tienen sus propias licencias: véanse
[`docs/third-party.md`](docs/third-party.md) y los [avisos](web/public/THIRD-PARTY-NOTICES.txt) que se
publican con el sitio.
