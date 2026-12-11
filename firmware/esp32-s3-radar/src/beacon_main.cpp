#include <Arduino.h>
#include <sstream>
#include "BleBeacon.h"
#include "FeedbackLed.h"
#include "SerialCommands.h"
BleBeacon beacon;
SerialCommands commands;
static void command(const std::string& line) {
    std::istringstream input(line);
    std::string verb,tokenText,secondsText,extra;
    input>>verb;
    if(verb=="SET" && (input>>tokenText>>secondsText) && !(input>>extra)) {
        gravity::Token token{}; int seconds=0;
        if(gravity::fromHex(tokenText,token) && gravity::parseInteger(secondsText,1,1800,seconds) &&
           beacon.set(token,uint32_t(seconds))) {
            if (beacon.revoking()) Serial.println("BEACON_SET_QUEUED");
            else Serial.printf("BEACON_SET remaining_s=%lu token_hidden\n",(unsigned long)beacon.remaining());
            return;
        }
    } else if(verb=="CLEAR" && !(input>>extra)) {
        if (!beacon.clear()) Serial.println("BEACON_REVOKE_FAILED advertising_stopped");
        else Serial.println(beacon.revoking() ? "BEACON_REVOKE_BURST_START" : "BEACON_CLEARED");
        return;
    } else if(verb=="STATUS" && !(input>>extra)) {
        Serial.printf("BEACON_STATUS remaining_s=%lu token_hidden\n",(unsigned long)beacon.remaining()); return;
    }
    Serial.println("COMMAND_REJECTED use SET/CLEAR/STATUS");
}
void setup() {
    Serial.begin(115200); delay(1000);
    static FeedbackLed boardRgb;
    if (boardRgb.isRgb()) {
        boardRgb.begin();
        Serial.printf("BEACON_RGB_STARTUP gpio=%s\n", boardRgb.level());
    }
    beacon.begin();
    Serial.println("GRAVITY_BEACON v2 TEST_COMPANY_ID no_token_not_advertising");
}
void loop() { beacon.tick(); commands.tick(command); beacon.tick(); delay(5); }
