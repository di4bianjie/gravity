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
bool serializeEvents(const std::vector<Event>& events, std::string& out);
struct Reply {
    bool valid = false;
    int accepted = 0;
    int matchCount = 0;
    bool led = false;
    uint32_t ttlSeconds = 0;
    std::string errorCode;
};
Reply validateReply(JsonVariantConst root, int httpStatus);
// Filtering skips nodes while streaming; its array/string contents are not retained.
template<typename Input> Reply parseReply(Input& input, int status) {
    StaticJsonDocument<256> filter;
    filter["accepted"] = true;
    filter["feedback"]["match_count"] = true;
    filter["feedback"]["led"] = true;
    filter["ttl_seconds"] = true;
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
    void apply(const Reply& reply, uint32_t now);
    void clear();
    bool expire(uint32_t now);
    bool expiresWithin(uint32_t now,uint32_t margin) const {
        return confirmed && ttlMs_ && (uint32_t(now-at_)>=ttlMs_ || ttlMs_-uint32_t(now-at_)<=margin);
    }
    bool confirmed = false;
    bool led = false;
    int matchCount = 0;
private:
    uint32_t at_ = 0, ttlMs_ = 0;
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
