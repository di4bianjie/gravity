#include "GravityCore.h"
#include <algorithm>
#include <cerrno>
#include <cstdlib>
#include <limits>

namespace gravity {
static int nibble(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}
bool fromHex(const std::string& text, Token& out) {
    if (text.size() != 32) return false;
    Token parsed{};
    for (size_t i = 0; i < 16; ++i) {
        const int a = nibble(text[i*2]), b = nibble(text[i*2+1]);
        if (a < 0 || b < 0) return false;
        parsed[i] = uint8_t(a*16+b);
    }
    out = parsed;
    return true;
}
std::string toHex(const Token& token) {
    const char* hex = "0123456789abcdef";
    std::string text(32, '0');
    for (size_t i=0; i<16; ++i) { text[i*2]=hex[token[i]>>4]; text[i*2+1]=hex[token[i]&15]; }
    return text;
}
std::array<uint8_t,26> encode(const Token& token) {
    std::array<uint8_t,26> data{{2,1,6,0x16,0xff,0xff,0xff,0x47,0x52,1}};
    std::copy(token.begin(),token.end(),data.begin()+10);
    return data;
}
bool decode(const uint8_t* data, size_t size, Token& token) {
    if (!data || size > 31) return false;
    bool found = false;
    Token parsed{};
    for (size_t pos=0; pos<size;) {
        const size_t length = data[pos++];
        if (length == 0) break;
        if (length > size-pos) return false;
        if (data[pos] == 0xff && length == 22) {
            const uint8_t* m = data+pos+1; // Raw AD, includes BOTH Company ID bytes.
            if (m[0]==0xff && m[1]==0xff && m[2]==0x47 && m[3]==0x52 && m[4]==1) {
                if (found) return false; // Ambiguous duplicate Gravity structures.
                std::copy(m+5,m+21,parsed.begin()); found=true;
            }
        }
        pos += length;
    }
    if (found) token=parsed;
    return found;
}
bool ScanRound::add(const Token& token, int rssi) {
    if (rssi < -127 || rssi > 0) return false;
    for (auto& item : items) if (item.token==token) { item.rssi=rssi; return true; }
    if (items.size() >= 128) { ++dropped; return false; }
    items.push_back({token,rssi}); return true;
}
bool EventQueue::push(const Token& token, int rssi) {
    if (rssi < -127 || rssi > 0 || events_.size() >= 128 ||
        bootId_.empty() || bootId_.size()>58 || counter_==std::numeric_limits<uint64_t>::max()) return false;
    const std::string id = bootId_+"-"+std::to_string(++counter_);
    events_.push_back({id,token,rssi}); return true;
}
std::vector<Event> EventQueue::batch() const {
    return {events_.begin(), events_.begin()+std::min(size_t(32),events_.size())};
}
void EventQueue::acknowledge(size_t count) {
    while(count-- && !events_.empty()) events_.pop_front();
}
bool serializeEvents(const std::vector<Event>& events, std::string& out, uint32_t generation) {
    if (events.size()>32 || (generation && events.size()!=1)) return false;
    DynamicJsonDocument doc(8192);
    JsonArray array=doc.createNestedArray("events");
    for(const auto& event:events) {
        if(event.id.empty() || event.id.size()>80 || event.rssi < -127 || event.rssi>0) return false;
        JsonObject item=array.createNestedObject();
        item["event_id"]=event.id;
        item["token"]=toHex(event.token);
        item["rssi"]=event.rssi;
        if (generation) item["generation"]=generation;
    }
    if(doc.overflowed()) return false;
    out.clear(); serializeJson(doc,out); return true;
}
bool serializeRevocation(const Token& token, uint32_t generation, std::string& out) {
    if (!generation) return false;
    StaticJsonDocument<256> doc;
    doc.createNestedArray("events");
    auto revoke = doc.createNestedObject("revocation");
    revoke["token"] = toHex(token);
    revoke["generation"] = generation;
    if (doc.overflowed()) return false;
    out.clear();
    serializeJson(doc, out);
    return true;
}
Reply validateReply(JsonVariantConst root, int status) {
    Reply reply;
    if(status != 200) {
        if(root["error"]["code"].is<const char*>()) {
            const std::string code=root["error"]["code"].as<const char*>();
            if(code.size()<=64) { reply.errorCode=code; reply.valid=true; }
        }
        return reply;
    }
    const auto feedback=root["feedback"];
    if(!root["accepted"].is<int>() || !feedback["match_count"].is<int>() ||
       !feedback["led"].is<const char*>() || !root["ttl_seconds"].is<int>()) return reply;
    reply.accepted=root["accepted"].as<int>();
    reply.matchCount=feedback["match_count"].as<int>();
    const std::string led=feedback["led"].as<const char*>();
    const int ttl=root["ttl_seconds"].as<int>();
    if(reply.accepted<0 || reply.accepted>32 || reply.matchCount<0 || ttl<0 || ttl>60 ||
       (led!="on" && led!="off") || (reply.matchCount==0)!=(led=="off") ||
       (reply.matchCount==0 ? ttl!=0 : ttl==0)) return Reply{};
    if (root["revocation_generation"].is<uint32_t>())
        reply.revocationGeneration = root["revocation_generation"].as<uint32_t>();
    if (root["paired_match"].is<bool>()) reply.pairedMatch = root["paired_match"].as<bool>() ? 1 : 0;
    reply.led=led=="on"; reply.ttlSeconds=uint32_t(ttl); reply.valid=true; return reply;
}
Action classify(int status,const Reply& reply) {
    if(status==200 && reply.valid) return Action::Success;
    if(status<=0 || status==408 || status==429 || status>=500 || (status==200 && !reply.valid)) return Action::Retry;
    return Action::Stop;
}
bool RetryBudget::failed(uint32_t now) {
    ++attempts_;
    if(attempts_>=4) return false;
    failedAt_=now; delay_=1000u << (attempts_-1); waiting_=true; return true;
}
FeedbackController::Request FeedbackController::beginRequest(uint32_t now, bool replay) {
    pending_ = true;
    return {++sequence_, now, replay};
}

bool FeedbackController::finishRequest(const Request& request, const Reply& reply, uint32_t now) {
    expire(now);
    if (!pending_ || request.sequence != sequence_) return false;
    pending_ = false;
    if (!reply.valid) return false;
    // Charge the response's remaining lease for the trip. A late positive
    // response must never resurrect a lease that could already have expired.
    const uint32_t age = now - request.startedAt;
    const uint32_t leaseMs = reply.ttlSeconds * 1000u;
    if (reply.led && age >= leaseMs) return false;
    const uint32_t previousRemaining = remainingMs(now);
    const bool duplicate = request.replay && reply.led && reply.accepted == 0;
    if (duplicate && previousRemaining == 0) return false;
    apply(reply, request.startedAt);
    // A retry that wrote no new observation may update the match count, but
    // cannot extend an existing lease or relight an expired output.
    if (duplicate && leaseMs - age > previousRemaining) {
        at_ = now;
        ttlMs_ = previousRemaining;
    }
    return true;
}

void FeedbackController::clear() {
    pending_ = false;
    confirmed = false;
    led = false;
    matchCount = 0;
    ttlMs_ = 0;
    phase_ = Phase::Cleared;
}

void FeedbackController::apply(const Reply& reply, uint32_t now) {
    if (!reply.valid) return;
    pending_ = false;
    confirmed = true;
    led = reply.led;
    matchCount = reply.matchCount;
    at_ = now;
    ttlMs_ = reply.ttlSeconds * 1000u;
    phase_ = reply.led ? Phase::Active : Phase::Cleared;
}

uint32_t FeedbackController::remainingMs(uint32_t now) const {
    const uint32_t elapsed = now - at_;
    return elapsed < ttlMs_ ? ttlMs_ - elapsed : 0;
}

bool FeedbackController::expire(uint32_t now) {
    if (phase_ != Phase::Active || remainingMs(now) != 0) return false;
    // An in-flight refresh may still return a fresh lease or an explicit clear.
    confirmed = false;
    led = false;
    matchCount = 0;
    ttlMs_ = 0;
    phase_ = Phase::Expired;
    return true;
}
bool BeaconLease::set(uint32_t remainingSeconds,uint32_t now) {
    if(!remainingSeconds || remainingSeconds>1800) return false;
    active_=true; at_=now; durationMs_=remainingSeconds*1000; return true;
}
uint32_t BeaconLease::remaining(uint32_t now) const {
    const uint32_t elapsed=uint32_t(now-at_);
    return active_ && elapsed<durationMs_ ? (durationMs_-elapsed+999)/1000 : 0;
}
bool parseInteger(const std::string& text,int minimum,int maximum,int& value) {
    if(text.empty()) return false;
    size_t i=text[0]=='-'?1:0;
    if(i==text.size()) return false;
    for(;i<text.size();++i) if(text[i]<'0'||text[i]>'9') return false;
    char* end=nullptr; errno=0; long parsed=strtol(text.c_str(),&end,10);
    if(errno || *end || parsed<minimum || parsed>maximum) return false;
    value=int(parsed); return true;
}
}
