#include "HostProtocol.h"
#include <cstring>

namespace gravity {
namespace {
class JsonInput {
public:
    JsonInput(const char* data, size_t length) : data_(data), length_(length) {}
    int read() { return position_ < length_ ? static_cast<unsigned char>(data_[position_++]) : -1; }
    size_t readBytes(char* buffer, size_t length) {
        const auto count = std::min(length, length_ - position_);
        memcpy(buffer, data_ + position_, count);
        position_ += count;
        return count;
    }
    bool atEnd() {
        int c;
        while ((c = read()) >= 0)
            if (c != ' ' && c != '\t' && c != '\n' && c != '\r') return false;
        return true;
    }
private:
    const char* data_;
    size_t length_, position_ = 0;
};
}

bool EventResult::authenticatedRejection() const {
    if (wire.failure != http::Failure::None || !reply.valid) return false;
    return (wire.status == 401 && reply.errorCode == "DEVICE_UNAUTHORIZED") ||
           (wire.status == 403 && (reply.errorCode == "DISCOVERY_DISABLED" ||
                                   reply.errorCode == "PAIR_SESSION_FORBIDDEN"));
}

Action EventResult::action() const {
    if (wire.failure == http::Failure::Redirect || wire.failure == http::Failure::Config) return Action::Stop;
    if (wire.failure != http::Failure::None) return Action::Retry;
    return classify(wire.status, reply);
}

EventResult readEventReply(http::Response wire, const char* body, UploadKind kind, uint32_t generation) {
    EventResult result;
    result.wire = wire;
    if (wire.failure != http::Failure::None) return result;
    StaticJsonDocument<448> filter;
    filter["accepted"] = true;
    filter["feedback"]["match_count"] = true;
    filter["feedback"]["led"] = true;
    filter["ttl_seconds"] = true;
    filter["paired_match"] = true;
    filter["revocation_generation"] = true;
    filter["revocation_outcome"] = true;
    filter["error"]["code"] = true;
    StaticJsonDocument<896> doc;
    JsonInput input(body, wire.size);
    if (deserializeJson(doc, input, DeserializationOption::Filter(filter),
                        DeserializationOption::NestingLimit(12)) || !input.atEnd()) {
        result.wire.failure = http::Failure::Json;
        return result;
    }
    result.reply = validateReply(doc.as<JsonVariantConst>(), wire.status);
    const auto& reply = result.reply;
    bool valid = reply.valid;
    if (valid && wire.status == 200 && kind == UploadKind::Observation) {
        valid = (reply.accepted == 0 || reply.accepted == 1) && reply.pairedMatch >= 0 &&
                reply.matchCount == reply.pairedMatch && reply.led == (reply.pairedMatch == 1) &&
                !doc.containsKey("revocation_generation") && !doc.containsKey("revocation_outcome");
    }
    if (valid && wire.status == 200 && kind == UploadKind::Clear) {
        const char* outcome = doc["revocation_outcome"] | "";
        if (!strcmp(outcome, "applied")) result.outcome = ClearOutcome::Applied;
        else if (!strcmp(outcome, "already_revoked")) result.outcome = ClearOutcome::AlreadyRevoked;
        else if (!strcmp(outcome, "superseded")) result.outcome = ClearOutcome::Superseded;
        valid = generation && reply.revocationGeneration == generation && result.outcome != ClearOutcome::Missing &&
                reply.accepted == 0 && reply.pairedMatch == 0 && !reply.led && reply.ttlSeconds == 0;
    }
    if (!valid) {
        result.reply = {};
        result.wire.failure = http::Failure::Json;
    }
    return result;
}

bool observationFresh(uint32_t capturedAt, uint32_t now) {
    return uint32_t(now - capturedAt) < http::ObservationMs;
}

bool mayApplyObservation(const Reply& reply, uint32_t sentGeneration, uint32_t activeGeneration,
                         uint32_t capturedAt, uint32_t now) {
    return reply.valid && sentGeneration && sentGeneration == activeGeneration && observationFresh(capturedAt, now) &&
           (!reply.led || reply.accepted == 1);
}
}
