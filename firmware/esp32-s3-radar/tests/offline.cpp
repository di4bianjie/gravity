#include <GravityCore.h>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <climits>
using namespace gravity;
static int passed=0;
static void check(bool condition,const char* name) {
    if(!condition) throw std::runtime_error(name);
    ++passed; std::cout<<"PASS "<<name<<"\n";
}
static Reply parse(const std::string& body,int status=200) { std::istringstream stream(body); return parseReply(stream,status); }
int main() {
 try {
    Token token{},decoded{};
    check(fromHex("00112233445566778899AABBCCDDEEFF",token),"token conversion accepts hex");
    check(toHex(token)=="00112233445566778899aabbccddeeff","leading zero and byte order preserved");
    check(!fromHex("0011",decoded) && !fromHex(std::string(32,'g'),decoded),"bad token rejected");
    const auto raw=encode(token);
    const std::array<uint8_t,26> expected{{2,1,6,0x16,0xff,0xff,0xff,0x47,0x52,1,0,0x11,0x22,0x33,0x44,0x55,0x66,0x77,0x88,0x99,0xaa,0xbb,0xcc,0xdd,0xee,0xff}};
    check(raw==expected,"advertisement exactly matches supplied v1 example");
    check(decode(raw.data(),raw.size(),decoded) && decoded==token,"raw advertisement parsed");
    auto mutated=raw; mutated[5]=0; check(!decode(mutated.data(),mutated.size(),decoded),"wrong Company ID rejected");
    mutated=raw; mutated[7]=0; check(!decode(mutated.data(),mutated.size(),decoded),"wrong magic rejected");
    mutated=raw; mutated[9]=2; check(!decode(mutated.data(),mutated.size(),decoded),"wrong version rejected");
    check(!decode(raw.data(),25,decoded),"truncated AD rejected");
    mutated=raw; mutated[3]=0x15; check(!decode(mutated.data(),mutated.size(),decoded),"wrong manufacturer length rejected");
    std::vector<uint8_t> shifted{2,9,'x'}; shifted.insert(shifted.end(),raw.begin(),raw.end());
    check(decode(shifted.data(),shifted.size(),decoded) && decoded==token,"AD traversal handles changed token offset");
    std::vector<uint8_t> malformed(raw.begin(),raw.end()); malformed.push_back(8);
    check(!decode(malformed.data(),malformed.size(),decoded),"malformed trailing AD rejected");
    ScanRound round; round.add(token,-72); round.add(token,-58); round.add(token,-64);
    check(round.items.size()==1 && round.items[0].rssi==-64,"dedup uses last valid RSSI");
    check(!round.add(token,-128) && round.items[0].rssi==-64,"invalid RSSI cannot overwrite valid reading");
    EventQueue queue("esp32-test-boot-0123456789");
    bool allQueued=true;
    for(int i=0;i<65;++i) allQueued=queue.push(token,-60) && allQueued;
    check(allQueued,"65 observations queued");
    auto batch=queue.batch(); std::string body,again;
    check(batch.size()==32 && serializeEvents(batch,body),"batch limited to 32");
    check(serializeEvents(queue.batch(),again) && body==again,"timeout retry retains byte-identical payload and IDs");
    DynamicJsonDocument doc(16384); check(!deserializeJson(doc,body),"request is valid JSON");
    check(doc.size()==1 && doc["events"].size()==32 && doc["events"][0].size()==3 &&
          doc["events"][0]["rssi"].is<int>() && doc["events"][0]["token"]==toHex(token),"request has only contracted fields and types");
    const auto oldId=batch[0].id; queue.acknowledge(32);
    check(queue.size()==33 && queue.batch()[0].id!=oldId,"new observations get new event IDs");
    queue.acknowledge(32); check(queue.batch().size()==1,"more than 32 split without losing tail");
    std::vector<Event> tooMany(33,{"id",token,-60}); check(!serializeEvents(tooMany,body),"oversized batch rejected");
    const std::vector<Event> emptyId{{"",token,-60}};
    const std::vector<Event> longId{{std::string(81,'a'),token,-60}};
    const std::vector<Event> badRssi{{"id",token,1}};
    const std::vector<Event> noEvents;
    check(!serializeEvents(emptyId,body) && !serializeEvents(longId,body) &&
          !serializeEvents(badRssi,body),"request boundary validation");
    check(serializeEvents(noEvents,body) && body=="{\"events\":[]}","empty query exact JSON");
    const std::string ok="{\"accepted\":0,\"nodes\":[],\"feedback\":{\"match_count\":1,\"led\":\"on\"},\"ttl_seconds\":60}";
    auto reply=parse(ok); check(reply.valid && reply.accepted==0 && reply.led && reply.matchCount==1,"LED independent of accepted");
    check(!parse("{\"accepted\":\"1\"}").valid && !parse("bad").valid,"malformed response rejected");
    std::string huge="{\"nodes\":[";
    for(int i=0;i<2000;++i) { if(i) huge+=","; huge+="{\"nickname\":\"discarded\",\"tags\":[1,2,3]}"; }
    huge+="],\"accepted\":1,\"feedback\":{\"match_count\":1,\"led\":\"on\"},\"ttl_seconds\":1}";
    check(parse(huge).valid,"large nodes streamed without caching");
    for(int status:{401,403,409,422}) {
        auto error=parse("{\"error\":{\"code\":\"INVALID_REQUEST\"}}",status);
        check(error.valid && classify(status,error)==Action::Stop,"permanent HTTP error stops retries");
    }
    for(const auto& pair:std::vector<std::pair<int,std::string>>{{401,"DEVICE_UNAUTHORIZED"},{403,"DISCOVERY_DISABLED"},{409,"EVENT_ID_CONFLICT"},{422,"INVALID_REQUEST"},{500,"DATABASE_FAILURE"},{500,"INTERNAL_ERROR"},{503,"DATABASE_BUSY"}}) {
        auto error=parse("{\"error\":{\"code\":\""+pair.second+"\"}}",pair.first);
        check(error.valid && error.errorCode==pair.second,"contract error code parsed");
    }
    check(classify(-1,{})==Action::Retry && classify(503,{})==Action::Retry && classify(500,{})==Action::Retry,"network and server errors retry");
    RetryBudget retry; check(retry.failed(100) && !retry.due(1099) && retry.due(1100),"first retry waits 1 second");
    check(retry.failed(1100) && !retry.due(3099) && retry.due(3100),"second retry waits 2 seconds");
    check(retry.failed(3100) && !retry.due(7099) && retry.due(7100) && !retry.failed(7100),"four attempts then stop");
    FeedbackController feedback; feedback.apply(reply,100);
    check(feedback.led && !feedback.expire(60099) && feedback.expire(60100) && !feedback.led,"TTL expires at exact boundary");
    feedback.apply(reply,UINT32_MAX-500); check(feedback.expire(59499),"feedback TTL handles millis wrap");
    feedback.apply(reply,10); feedback.clear(); check(!feedback.confirmed && !feedback.led && feedback.matchCount==0,"network failure clears confirmation");
    BeaconLease lease; check(lease.set(7,1000) && lease.remaining(2000)==6 && !lease.active(8000),"beacon uses provided remaining TTL");
    check(!lease.set(0,0) && !lease.set(1801,0),"invalid beacon TTL rejected");
    lease.set(2,UINT32_MAX-500); check(!lease.active(1499),"beacon TTL handles millis wrap");
    int value; check(parseInteger("-127",-127,0,value) && value==-127 && !parseInteger("-60x",-127,0,value) && !parseInteger("999999999999999999999",1,1800,value),"serial numeric input strict");
    std::cout<<"PASS total="<<passed<<" (offline shared production core)\n"; return 0;
 } catch(const std::exception& e) { std::cerr<<"FAIL "<<e.what()<<"\n"; return 1; }
}
