#pragma once

// Copy to ble_pairing.local.h before building the paired firmware.
// Provision the same independently generated 16-byte secret on both boards.
#define GRAVITY_BLE_PAIR_KEY_HEX ""

#ifdef GRAVITY_HOST
// Use the current backend session token that will be supplied to SET on B.
#define GRAVITY_BLE_SESSION_TOKEN_HEX ""
#endif
