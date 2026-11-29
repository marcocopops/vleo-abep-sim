/* Service, subtype, event and failure code numbers from docs/icd-tmtc.md. */
#ifndef APP_TMTC_IDS_H
#define APP_TMTC_IDS_H

/* Services and subtypes (ICD §5). */
#define SVC_VERIFICATION      1u
#define SUB_ACCEPT_OK         1u
#define SUB_ACCEPT_FAIL       2u

#define SVC_HOUSEKEEPING      3u
#define SUB_HK_REPORT         25u

#define SVC_EVENT             5u
#define SUB_EVENT_INFO        1u
#define SUB_EVENT_LOW         2u
#define SUB_EVENT_MEDIUM      3u
#define SUB_EVENT_HIGH        4u

#define SVC_TEST              17u
#define SUB_ARE_YOU_ALIVE     1u
#define SUB_ALIVE_REPORT      2u

#define SVC_PARAM             20u
#define SUB_PARAM_GET         1u
#define SUB_PARAM_REPORT      2u
#define SUB_PARAM_SET         3u

#define SVC_MODE              128u
#define SUB_MODE_SET          1u

/* TM(1,2) failure codes (ICD §6). Code 1 is reserved. */
#define TC_FAIL_NONE          0u
#define TC_FAIL_BAD_SERVICE   2u
#define TC_FAIL_BAD_SUBTYPE   3u
#define TC_FAIL_BAD_LENGTH    4u
#define TC_FAIL_BAD_PARAM_ID  5u
#define TC_FAIL_BAD_VALUE     6u
#define TC_FAIL_NOT_ALLOWED   7u
#define TC_FAIL_BAD_TYPE      8u

/* Event IDs (ICD §7.3). */
#define EVT_BOOT              0x0001u
#define EVT_MODE_CHANGED      0x0002u
#define EVT_LINK_ERRORS       0x0003u
#define EVT_LOG               0x00F0u
#define EVT_DENS_INIT_FAILED  0x0100u
#define EVT_PPU_INIT_FAILED   0x0101u
#define EVT_INSUFFICIENT_INTAKE 0x0102u
#define EVT_SENSOR_FAULT      0x0103u
#define EVT_PPU_FAULT         0x0104u
#define EVT_PPU_LINK_FAULT    0x0105u
#define EVT_THRUST_SHORTFALL  0x0106u
#define EVT_FAULT_CLEARED     0x0107u

/* Fault bits (ICD §7.4). */
#define FAULT_BIT_SENSOR      0x01u
#define FAULT_BIT_PPU         0x02u
#define FAULT_BIT_PPU_LINK    0x04u
#define FAULT_BIT_SHORTFALL   0x08u
/* The faults that block SAFE -> NOMINAL: all but the shortfall. */
#define FAULT_MASK_BLOCKING   (FAULT_BIT_SENSOR | FAULT_BIT_PPU | FAULT_BIT_PPU_LINK)

/* MODE_CHANGED causes. */
#define MODE_CAUSE_TC         0u
#define MODE_CAUSE_FDIR       1u
#define MODE_CAUSE_BOOT       2u

/* HK structure IDs (ICD §7.1). */
#define HK_SID_PLATFORM       1u

#endif
