#pragma once

#include <BleRevocation.h>

#if __has_include("ble_pairing.local.h")
#include "ble_pairing.local.h"
#endif

namespace gravity {
bool pairHmac(const Token& key, const uint8_t* input, size_t size, uint8_t* digest);

inline bool loadPairKey(Token& key) {
#ifdef GRAVITY_BLE_PAIR_KEY_HEX
    return fromHex(GRAVITY_BLE_PAIR_KEY_HEX, key) && key != Token{};
#else
    (void)key;
    return false;
#endif
}
}
