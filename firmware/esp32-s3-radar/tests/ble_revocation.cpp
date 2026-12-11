#include <BleRevocation.h>
#include <windows.h>
#include <bcrypt.h>
#include <algorithm>
#include <cstdlib>
#include <iostream>
#include <sstream>

namespace {
int passed = 0;
void check(bool ok, const char* name) {
    if (!ok) {
        std::cerr << "FAIL " << name << '\n';
        std::exit(1);
    }
    ++passed;
    std::cout << "PASS " << name << '\n';
}

bool testHmac(const gravity::Token& key, const uint8_t* bytes, size_t size, uint8_t* out) {
    BCRYPT_ALG_HANDLE algorithm = nullptr;
    if (BCryptOpenAlgorithmProvider(&algorithm, BCRYPT_SHA256_ALGORITHM, nullptr,
                                    BCRYPT_ALG_HANDLE_HMAC_FLAG) < 0) return false;
    BCRYPT_HASH_HANDLE hash = nullptr;
    bool ok = BCryptCreateHash(algorithm, &hash, nullptr, 0, const_cast<uint8_t*>(key.data()),
                               static_cast<ULONG>(key.size()), 0) >= 0;
    if (ok) ok = BCryptHashData(hash, const_cast<uint8_t*>(bytes), static_cast<ULONG>(size), 0) >= 0 &&
                 BCryptFinishHash(hash, out, 32, 0) >= 0;
    if (hash) BCryptDestroyHash(hash);
    BCryptCloseAlgorithmProvider(algorithm, 0);
    return ok;
}
}

int main() {
    using namespace gravity;
    Token key{}, token{};
    key.fill(0x0b);
    token.fill(0x9a);
    PairFrame frame{};
    PairMessage decoded{};
    check(encodePair(frame, {PairEvent::Revoke, 17}, key, token, testHmac) &&
          decodePair(frame.data(), frame.size(), key, token, testHmac, decoded) &&
          decoded.event == PairEvent::Revoke && decoded.generation == 17, "authenticated CLEAR round trip");
    Token expected{};
    check(fromHex("3a8fccb8773756bcaf60c4e059baf651", expected) &&
          std::equal(expected.begin(), expected.end(), frame.begin() + 15), "HMAC tag matches independent vector");
    Token legacy{};
    check(!decode(frame.data(), frame.size(), legacy), "V1 decoder ignores V2");
    auto previous = encode(token);
    check(!decodePair(previous.data(), previous.size(), key, token, testHmac, decoded), "V2 rejects V1 downgrade");
    Token wrongPeer{};
    check(!decodePair(frame.data(), frame.size(), wrongPeer, token, testHmac, decoded), "wrong peer key rejected");
    check(!decodePair(frame.data(), frame.size(), key, wrongPeer, testHmac, decoded), "wrong backend session rejected");
    auto tampered = frame;
    tampered[10] = 1;
    check(!decodePair(tampered.data(), tampered.size(), key, token, testHmac, decoded), "event type authenticated");
    tampered = frame;
    tampered[14] ^= 1;
    check(!decodePair(tampered.data(), tampered.size(), key, token, testHmac, decoded), "generation authenticated");
    check(!decodePair(frame.data(), 30, key, token, testHmac, decoded), "truncated frame rejected");
    check(!encodePair(tampered, {PairEvent::Revoke, 0}, key, token, testHmac), "generation zero rejected");

    PairOrder sessions;
    check(sessions.apply({PairEvent::Active, 17}) && sessions.active() == 17, "normal advertising activates generation");
    check(sessions.apply(decoded) && !sessions.active() && sessions.revoked() == 17, "CLEAR closes current generation");
    check(!sessions.apply(decoded) && sessions.revoked() == 17, "repeated CLEAR idempotent");
    check(!sessions.apply({PairEvent::Active, 17}), "early CLEAR cannot be undone by late ACTIVE");
    PairOrder reboot(sessions.checkpoint());
    check(!reboot.apply(decoded) && !reboot.apply({PairEvent::Active, 17}), "replayed closed generation rejected after reboot");
    check(reboot.apply({PairEvent::Active, 18}) && reboot.active() == 18, "new advertising after CLEAR");
    check(!reboot.apply(decoded) && reboot.active() == 18, "old CLEAR cannot override new generation");
    check(reboot.apply({PairEvent::Revoke, 19}) && !reboot.active(), "CLEAR received even if ACTIVE was lost");
    check(PairOrder(reboot.checkpoint()).revoked() == 19, "offline revocation remains queued across reboot");

    std::string json;
    check(serializeRevocation(token, 19, json) &&
          json == "{\"events\":[],\"revocation\":{\"token\":\"" + toHex(token) + "\",\"generation\":19}}",
          "revocation framing uses existing upload route");
    std::istringstream source(R"({"accepted":0,"feedback":{"match_count":0,"led":"off"},"ttl_seconds":0,"revocation_generation":4294967295})");
    const auto ack = parseReply(source, 200);
    check(ack.valid && ack.revocationGeneration == UINT32_MAX, "generation acknowledgement preserves 32 bits");
    std::cout << "PASS total=" << passed << " (BLE revocation)\n";
}
