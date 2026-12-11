#include "BlePairing.h"
#include <mbedtls/md.h>

bool gravity::pairHmac(const Token& key, const uint8_t* input, size_t size, uint8_t* digest) {
    const auto* type = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
    return type && mbedtls_md_hmac(type, key.data(), key.size(), input, size, digest) == 0;
}
