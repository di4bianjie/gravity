#include "HostProtocol.h"
#include "PairCheckpoint.h"
#include <cassert>
#include <cstring>
#include <iostream>
#include <utility>

using namespace gravity;
using namespace gravity::http;

namespace {
class Bytes : public Input {
public:
    Bytes(std::string text, bool slow = false) : text_(std::move(text)), slow_(slow) {}
    int byte() override {
        if (position_ == text_.size()) return slow_ ? -2 : -1;
        return static_cast<unsigned char>(text_[position_++]);
    }
private:
    std::string text_;
    size_t position_ = 0;
    bool slow_;
};

EventResult event(std::string wire, UploadKind kind = UploadKind::Observation, uint32_t generation = 7, bool slow = false) {
    Bytes input(std::move(wire), slow);
    char body[PairedBytes];
    auto response = readResponse(input, body, sizeof(body));
    return readEventReply(response, body, kind, generation);
}

std::string fixed(int status, const std::string& body, const std::string& type = "application/json") {
    return "HTTP/1.1 " + std::to_string(status) + " status\r\nContent-Type: " + type +
           "\r\nContent-Length: " + std::to_string(body.size()) + "\r\n\r\n" + body;
}

const std::string positive = R"({"accepted":1,"paired_match":true,"feedback":{"match_count":1,"led":"on"},"ttl_seconds":60})";
const std::string duplicate = R"({"accepted":0,"paired_match":true,"feedback":{"match_count":1,"led":"on"},"ttl_seconds":58})";

std::string clearance(const char* outcome, uint32_t generation = 7) {
    return "{\"revocation_outcome\":\"" + std::string(outcome) + "\",\"revocation_generation\":" +
           std::to_string(generation) + R"(,"accepted":0,"paired_match":false,"feedback":{"match_count":0,"led":"off"},"ttl_seconds":0})";
}
}

int main() {
    Endpoint parsed;
    assert(parseEndpoint("https://gravity.test:8443/", false, parsed));
    assert(parsed.tls && parsed.host == "gravity.test" && parsed.port == 8443);
    assert(!parseEndpoint("http://192.168.1.2", false, parsed));
    assert(parseEndpoint("http://192.168.1.2", true, parsed) && !parsed.tls);
    for (const auto& url : {"https://gravity.test/?sharecode=lab", "https://user@host", "https://host/#fragment",
                            "https://127.0.0.1", "https://host:0", "https://host:65536", "https://host:12:3",
                            "https://host..test", "https://host.test//", "https://host.test\r\n"})
        assert(!parseEndpoint(url, false, parsed));
    assert(!validDeviceToken("test\r\nHeader: value"));
    assert(validDeviceToken("fixture-only_5"));
    std::cout << "PASS endpoint policy, header token validation and explicit legacy HTTP opt-in\n";

    assert(event(fixed(200, positive, "Application/JSON; charset=utf-8")).action() == Action::Success);
    const auto gateway = event(fixed(403, "<html>gateway</html>", "text/html"));
    assert(gateway.wire.status == 403 && gateway.wire.failure == Failure::ContentType &&
           !gateway.authenticatedRejection() && gateway.action() == Action::Retry);
    const auto auth = event(fixed(401, R"({"error":{"code":"DEVICE_UNAUTHORIZED","message":"redacted"}})"));
    assert(auth.authenticatedRejection() && auth.action() == Action::Stop);
    for (int status : {429, 502}) assert(event(fixed(status, R"({"error":{"code":"TEMPORARY"}})")).action() == Action::Retry);
    assert(event("HTTP/1.1 302 Found\r\nLocation: https://different.test/\r\n\r\n").wire.failure == Failure::Redirect);
    assert(event(fixed(200, positive + "{}" )).wire.failure == Failure::Json);
    std::cout << "PASS 200 JSON, application 401, gateway 403 HTML, 429, 502, blocked redirect and exact JSON envelope\n";

    char size[16];
    snprintf(size, sizeof(size), "%x", unsigned(positive.size()));
    const std::string chunked = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n";
    assert(event(chunked + size + ";ignored=1\r\n" + positive + "\r\n0\r\nX-Trailer: ok\r\n\r\n").action() == Action::Success);
    assert(event(chunked + "2\r\n{").wire.failure == Failure::Truncated);
    assert(event(chunked + "2\r\n{").action() == Action::Retry);
    assert(event(chunked + "2\r\n{", UploadKind::Observation, 7, true).wire.failure == Failure::Timeout);
    const auto truncated = fixed(200, positive).substr(0, fixed(200, positive).size()-1);
    assert(event(truncated).wire.failure == Failure::Truncated);
    assert(event(fixed(200, std::string(PairedBytes + 1, ' '))).wire.failure == Failure::TooLarge);
    assert(event(chunked + "2001\r\n").wire.failure == Failure::TooLarge);
    assert(event(fixed(200, positive).insert(14, "\r\nX-Long: " + std::string(600, 'a'))).wire.failure == Failure::TooLarge);
    assert(event("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\nTransfer-Encoding: chunked\r\n\r\n").wire.failure == Failure::Framing);
    std::cout << "PASS chunked incl trailers, framing ambiguity, truncation, body and header limits, slow read deadline\n";

    for (auto outcome : {"applied", "already_revoked", "superseded"})
        assert(event(fixed(200, clearance(outcome)), UploadKind::Clear).action() == Action::Success);
    assert(event(fixed(200, clearance("unknown")), UploadKind::Clear).action() == Action::Retry);
    assert(event(fixed(200, clearance("applied", 8)), UploadKind::Clear).action() == Action::Retry);
    assert(event(fixed(200, clearance("applied"))).action() == Action::Retry);
    assert(event(fixed(200, positive), UploadKind::Clear).action() == Action::Retry);
    const Reply good = event(fixed(200, positive)).reply;
    assert(mayApplyObservation(good, 7, 7, 100, 130));
    assert(!mayApplyObservation(good, 7, 0, 100, 130));
    assert(!mayApplyObservation(good, 7, 8, 100, 130));
    assert(!mayApplyObservation(good, 7, 7, 100, 10100));
    assert(!mayApplyObservation(event(fixed(200, duplicate)).reply, 7, 7, 100, 130));
    assert(observationFresh(0xffffff00, 12));
    assert(!observationFresh(0xffffff00, 13000));
    std::cout << "PASS exact CLEAR outcome/generation, lost-response duplicate stays inert, stale/wrapped observations\n";

    PairCheckpoint store;
    assert(store.restore(0));
    assert(store.prepare({PairEvent::Active, 7}) && store.active() == 0);
    auto disk = store.candidate();
    store.commit(true);
    assert(store.active() == 7);
    assert(store.prepare({PairEvent::Revoke, 7}) && store.active() == 0 && store.revoked() == 0);
    store.commit(false);
    assert(!store.prepare({PairEvent::Active, 8}) && store.active() == 0);
    PairCheckpoint resetDuringWrite;
    assert(resetDuringWrite.restore(disk));
    assert(resetDuringWrite.active() == 0 && !resetDuringWrite.prepare({PairEvent::Active, 7}));
    assert(resetDuringWrite.prepare({PairEvent::Revoke, 7}));
    disk = resetDuringWrite.candidate();
    resetDuringWrite.commit(true);
    PairCheckpoint resetAfterCommit;
    assert(resetAfterCommit.restore(disk) && resetAfterCommit.revoked() == 7 && resetAfterCommit.active() == 0);
    assert(!resetAfterCommit.prepare({PairEvent::Active, 6}) && !resetAfterCommit.prepare({PairEvent::Active, 7}));
    assert(resetAfterCommit.prepare({PairEvent::Active, 8}));
    resetAfterCommit.commit(true);
    assert(resetAfterCommit.active() == 8 && resetAfterCommit.revoked() == 7);
    PairCheckpoint corrupt;
    assert(!corrupt.restore((uint64_t(7) << 32) | 8));
    std::cout << "PASS durable transition publication, write fault, reset on both sides of commit, CLEAR retry and corrupt record\n";
}
