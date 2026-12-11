#include "BleRevocation.h"
#include <algorithm>
#include <iterator>

namespace gravity {
namespace {
constexpr uint8_t kHeader[]{2, 1, 6, 27, 0xff, 0xff, 0xff, 0x47, 0x52, 2};
constexpr size_t kSignedSize = 15;
constexpr size_t kTagSize = 16;

bool valid(PairEvent event) {
    return event == PairEvent::Active || event == PairEvent::Revoke;
}

bool authenticate(const uint8_t* frame, const Token& key, const Token& token, PairMac mac,
                  uint8_t (&digest)[32]) {
    std::array<uint8_t, kSignedSize + 16> input{};
    std::copy_n(frame, kSignedSize, input.begin());
    std::copy(token.begin(), token.end(), input.begin() + kSignedSize);
    return mac(key, input.data(), input.size(), digest);
}
}

bool encodePair(PairFrame& frame, PairMessage message, const Token& key, const Token& token, PairMac mac) {
    if (!valid(message.event) || !message.generation) return false;
    std::copy(std::begin(kHeader), std::end(kHeader), frame.begin());
    frame[10] = static_cast<uint8_t>(message.event);
    for (unsigned i = 0; i < 4; ++i) frame[11 + i] = uint8_t(message.generation >> (24 - 8 * i));
    uint8_t digest[32];
    if (!authenticate(frame.data(), key, token, mac, digest)) return false;
    std::copy_n(digest, kTagSize, frame.begin() + kSignedSize);
    return true;
}

bool decodePair(const uint8_t* data, size_t size, const Token& key, const Token& token, PairMac mac,
                PairMessage& message) {
    if (!data || size != PairFrame{}.size() || !std::equal(std::begin(kHeader), std::end(kHeader), data))
        return false;
    const auto event = static_cast<PairEvent>(data[10]);
    if (!valid(event)) return false;
    uint32_t generation = 0;
    for (unsigned i = 11; i < kSignedSize; ++i) generation = (generation << 8) | data[i];
    uint8_t digest[32];
    if (!generation || !authenticate(data, key, token, mac, digest)) return false;
    uint8_t difference = 0;
    for (size_t i = 0; i < kTagSize; ++i) difference |= digest[i] ^ data[kSignedSize + i];
    if (difference) return false;
    message = {event, generation};
    return true;
}

bool PairOrder::apply(PairMessage message) {
    if (!valid(message.event) || !message.generation || message.generation < latest_) return false;
    if (message.event == PairEvent::Active && message.generation == latest_) return false;
    if (message.event == PairEvent::Revoke && message.generation <= revoked_) return false;
    latest_ = message.generation;
    if (message.event == PairEvent::Revoke) revoked_ = latest_;
    return true;
}
}
