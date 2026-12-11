#pragma once

#include "GravityCore.h"

namespace gravity {
enum class PairEvent : uint8_t { Active = 1, Revoke = 2 };
using PairFrame = std::array<uint8_t, 31>;
using PairMac = bool (*)(const Token&, const uint8_t*, size_t, uint8_t*);

struct PairMessage {
    PairEvent event;
    uint32_t generation;
};

// The pairing key and the provisioned session token are never carried in V2.
bool encodePair(PairFrame& frame, PairMessage message, const Token& key, const Token& token, PairMac mac);
bool decodePair(const uint8_t* data, size_t size, const Token& key, const Token& token, PairMac mac,
                PairMessage& message);

class PairOrder {
public:
    explicit PairOrder(uint64_t checkpoint = 0)
        : latest_(uint32_t(checkpoint >> 32)), revoked_(uint32_t(checkpoint)) {}

    bool apply(PairMessage message);
    uint32_t active() const { return latest_ > revoked_ ? latest_ : 0; }
    uint32_t revoked() const { return revoked_; }
    uint64_t checkpoint() const { return (uint64_t{latest_} << 32) | revoked_; }

private:
    uint32_t latest_, revoked_;
};
}
