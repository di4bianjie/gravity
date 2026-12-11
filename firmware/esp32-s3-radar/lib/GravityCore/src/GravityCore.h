#pragma once
#include <array>
#include <cstdint>
#include <cstdio>
#include <deque>
#include <string>
#include <vector>
#include <ArduinoJson.h>

namespace gravity {
using Token = std::array<uint8_t, 16>;
bool fromHex(const std::string& text, Token& out);
std::string toHex(const Token& token);
std::array<uint8_t, 26> encode(const Token& token);
bool decode(const uint8_t* data, size_t size, Token& token);
struct Observation { Token token; int rssi; };
class ScanRound {
public:
    bool add(const Token& token, int rssi);
    void clear() { items.clear(); dropped = 0; }
    std::vector<Observation> items;
    unsigned dropped = 0;
};
struct Event { std::string id; Token token; int rssi; };
class EventQueue {
public:
    explicit EventQueue(std::string bootId) : bootId_(std::move(bootId)) {}
    bool push(const Token& token, int rssi);
    std::vector<Event> batch() const;
    void acknowledge(size_t count);
    size_t size() const { return events_.size(); }
private:
    std::string bootId_;
    uint64_t counter_ = 0;
    std::deque<Event> events_;
};
bool serializeEvents(const std::vector<Event>& events, std::string& out, uint32_t generation = 0);
bool serializeRevocation(const Token& token, uint32_t generation, std::string& out);
struct Reply {
    bool valid = false;
    int accepted = 0;
    int matchCount = 0;
    bool led = false;
    uint32_t ttlSeconds = 0;
    uint32_t revocationGeneration = 0;
    int pairedMatch = -1;
    std::string errorCode;
};
Reply validateReply(JsonVariantConst root, int httpStatus);
// Filtering skips nodes while streaming; its array/string contents are not retained.
template<typename Input> Reply parseReply(Input& input, int status) {
    StaticJsonDocument<384> filter;
    filter["accepted"] = true;
    filter["feedback"]["match_count"] = true;
    filter["feedback"]["led"] = true;
    filter["ttl_seconds"] = true;
    filter["revocation_generation"] = true;
    filter["paired_match"] = true;
    filter["error"]["code"] = true;
    StaticJsonDocument<768> doc;
    if (deserializeJson(doc, input, DeserializationOption::Filter(filter),
                        DeserializationOption::NestingLimit(12))) return Reply{};
    return validateReply(doc.as<JsonVariantConst>(), status);
}
enum class Action { Success, Retry, Stop };
Action classify(int httpStatus, const Reply& reply);
class RetryBudget {
public:
    bool due(uint32_t now) const { return !waiting_ || uint32_t(now - failedAt_) >= delay_; }
    bool failed(uint32_t now);
    void reset() { attempts_ = 0; waiting_ = false; }
    unsigned attempts() const { return attempts_; }
private:
    unsigned attempts_ = 0;
    bool waiting_ = false;
    uint32_t failedAt_ = 0, delay_ = 0;
};
class FeedbackController {
public:
    enum class Phase { Idle, Active, Expired, Cleared };
    struct Request { uint64_t sequence; uint32_t startedAt; bool replay; };

    Request beginRequest(uint32_t now, bool replay = false);
    bool finishRequest(const Request& request, const Reply& reply, uint32_t now);
    void invalidateRequest() { pending_ = false; }
    void apply(const Reply& reply, uint32_t now);
    void clear();
    bool expire(uint32_t now);
    uint32_t remainingMs(uint32_t now) const;
    Phase phase() const { return phase_; }
    bool confirmed = false;
    bool led = false;
    int matchCount = 0;
private:
    uint32_t at_ = 0, ttlMs_ = 0;
    uint64_t sequence_ = 0;
    bool pending_ = false;
    Phase phase_ = Phase::Idle;
};
class BeaconLease {
public:
    bool set(uint32_t remainingSeconds, uint32_t now);
    uint32_t remaining(uint32_t now) const;
    void clear() { active_ = false; }
    bool active(uint32_t now) const { return remaining(now) > 0; }
private:
    bool active_ = false;
    uint32_t at_ = 0, durationMs_ = 0;
};
bool parseInteger(const std::string& text, int minimum, int maximum, int& value);
}
