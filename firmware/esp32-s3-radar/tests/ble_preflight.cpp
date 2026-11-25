// Fixed public fixtures only. Exercises the real shared production core, no radio.
#include <GravityCore.h>
#include <algorithm>
#include <iostream>
#include <set>
#include <stdexcept>
using namespace gravity;
static int passed=0;
static void check(bool ok,const char* label) {
    if(!ok) throw std::runtime_error(label);
    ++passed; std::cout<<"PASS "<<label<<"\n";
}
int main() {
 try {
    Token a{},b{},out{};
    check(fromHex("00112233445566778899AABBCCDDEEFF",a),"public fixture uppercase accepted");
    check(toHex(a)=="00112233445566778899aabbccddeeff","leading zero normalized without reversing bytes");
    fromHex("ffeeddccbbaa99887766554433221100",b);
    const auto raw=encode(a);
    check(raw[10]==0 && raw[11]==0x11 && raw[25]==0xff,"raw token byte order");
    check(decode(raw.data(),26,out) && out==a,"26 byte packet accepted");
    check(!decode(nullptr,26,out),"null pointer rejected");
    check(!decode(raw.data(),0,out),"zero length rejected");
    bool truncated=true;
    for(size_t n=1;n<26;++n) truncated=(!decode(raw.data(),n,out)) && truncated;
    check(truncated,"all 25 nonempty truncation lengths rejected");
    std::vector<uint8_t> padded(raw.begin(),raw.end()); padded.resize(31,0);
    check(decode(padded.data(),31,out) && out==a,"31 byte packet with zero terminator accepted");
    padded.push_back(0);
    check(!decode(padded.data(),32,out),"32 byte packet rejected");
    auto m=raw; m[3]=0xff;
    check(!decode(m.data(),m.size(),out),"AD length exceeds buffer rejected");
    m=raw; m[3]=21; check(!decode(m.data(),m.size(),out),"short manufacturer field rejected");
    std::vector<uint8_t> longer(raw.begin(),raw.end()); longer[3]=23; longer.push_back(0);
    check(!decode(longer.data(),longer.size(),out),"long manufacturer field rejected");
    m=raw;m[5]=0;check(!decode(m.data(),m.size(),out),"Company ID low byte checked");
    m=raw;m[6]=0;check(!decode(m.data(),m.size(),out),"Company ID high byte checked");
    m=raw;m[7]=0;check(!decode(m.data(),m.size(),out),"Magic first byte checked");
    m=raw;m[8]=0;check(!decode(m.data(),m.size(),out),"Magic second byte checked");
    m=raw;m[9]=0;check(!decode(m.data(),m.size(),out),"version zero rejected");
    m=raw;m[9]=2;check(!decode(m.data(),m.size(),out),"future version rejected");
    m=raw;m[4]=0x16;check(!decode(m.data(),m.size(),out),"wrong AD type rejected");
    std::vector<uint8_t> moved{1,0x0a,2,0x09,'x'};
    moved.insert(moved.end(),raw.begin(),raw.end());
    check(moved.size()==31 && decode(moved.data(),moved.size(),out) && out==a,"multiple unrelated ADs and moved token at size limit");
    m=raw;m[0]=0;check(!decode(m.data(),m.size(),out),"zero AD terminates before Gravity structure");
    m=raw;m[3]=0;check(!decode(m.data(),m.size(),out),"Flags alone has no Gravity structure");
    std::vector<uint8_t> manufacturer(raw.begin()+5,raw.end());
    check(!decode(manufacturer.data(),manufacturer.size(),out),"manufacturer-only buffer is not full AdvData");

    ScanRound round;
    check(round.add(a,-72) && round.add(b,-80),"two Beacons collected");
    check(round.add(a,-58) && round.add(b,-90) && round.add(a,-64),"interleaved repeat callbacks accepted");
    check(round.items.size()==2 && round.items[0].rssi==-64 && round.items[1].rssi==-90,"dedup retains final RSSI per Beacon not strongest");
    check(!round.add(a,1) && !round.add(b,-128) && round.items[0].rssi==-64 && round.items[1].rssi==-90,"invalid repeats preserve both observations");
    EventQueue queue("esp32-public-boot-fixture");
    bool pushed=true;
    // Same public core handoff as MainStateMachine after scanner.scan() returns.
    for(const auto& obs:round.items) pushed=queue.push(obs.token,obs.rssi) && pushed;
    auto batch=queue.batch();
    check(pushed && batch.size()==2 && batch[0].token==a && batch[1].token==b,"completed round handed to queue once per Beacon");
    check(batch[0].id!=batch[1].id && batch[0].rssi==-64 && batch[1].rssi==-90,"separate event IDs with final RSSI");
    std::string first,retry;
    check(serializeEvents(batch,first),"round events serialize");
    DynamicJsonDocument doc(4096); auto error=deserializeJson(doc,first);
    check(!error && doc.size()==1 && doc["events"].size()==2 && doc["events"][0].size()==3 &&
        doc["events"][0]["token"]==toHex(a) && doc["events"][1]["token"]==toHex(b),"multi Beacon JSON contains only contracted data");
    RetryBudget budget;
    bool retryStable=true;
    uint32_t now=0;
    for(int status:{-1,503,500}) {
        retryStable=classify(status,{})==Action::Retry && budget.failed(now) && retryStable;
        serializeEvents(queue.batch(),retry);
        retryStable=(first==retry && queue.size()==2) && retryStable;
        now+=4000;
    }
    check(retryStable,"timeout and server failures preserve exact IDs token RSSI and JSON");
    check(!budget.failed(now),"fourth failed attempt exhausts retry budget");
    check(serializeEvents(queue.batch(),retry) && first==retry,"retry exhaustion does not mutate queue payload");
    queue.acknowledge(2); round.clear();
    check(queue.size()==0 && round.items.empty() && round.dropped==0,"acknowledgement and new round clear observations");
    round.add(a,-65);queue.push(round.items[0].token,round.items[0].rssi);
    check(queue.batch()[0].id!=batch[0].id,"same Beacon in next round gets new event ID");
    queue.acknowledge(1); round.clear();
    for(const auto& obs:round.items) queue.push(obs.token,obs.rssi);
    check(queue.size()==0,"empty scan round generates no events");
    bool all=true;
    for(unsigned i=0;i<128;++i) { Token t{};t[15]=uint8_t(i);all=round.add(t,-70) && all; }
    Token extra{};extra[0]=1;
    check(all && round.items.size()==128,"128 distinct Beacons fit scan round");
    check(!round.add(extra,-60) && round.dropped==1,"129th distinct Beacon dropped explicitly");
    Token zero{};
    check(round.add(zero,0) && round.items[0].rssi==0 && round.dropped==1,"duplicate can update full round at RSSI upper boundary");
    round.add(zero,-127);
    check(round.items[0].rssi==-127,"RSSI lower boundary accepted");
    for(const auto& obs:round.items) all=queue.push(obs.token,obs.rssi) && all;
    check(all && queue.size()==128 && !queue.push(extra,-60),"queue capacity 128 rejects overflow");
    std::set<std::string> ids;size_t batches=0;
    while(queue.size()) {
        const auto part=queue.batch();
        if(part.size()!=32 || !serializeEvents(part,retry)) throw std::runtime_error("four batches of 32");
        for(const auto& event:part) ids.insert(event.id);
        queue.acknowledge(part.size());++batches;
    }
    check(batches==4 && ids.size()==128,"128 events drained in four batches with unique IDs");
    EventQueue invalid("");EventQueue longBoot(std::string(59,'x'));
    check(!invalid.push(a,-60) && !longBoot.push(a,-60),"invalid boot ID rejected");
    EventQueue otherBoot("esp32-public-other-boot");otherBoot.push(a,-60);
    check(otherBoot.batch()[0].id!=batch[0].id,"different boot ID produces distinct event ID");
    std::cout<<"PASS total="<<passed<<" (additional BLE core offline assertions)\n";
    return 0;
 } catch(const std::exception& error) { std::cerr<<"FAIL "<<error.what()<<"\n"; return 1; }
}
