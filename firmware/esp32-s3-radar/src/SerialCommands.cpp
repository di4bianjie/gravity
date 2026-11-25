#include "SerialCommands.h"
void SerialCommands::tick(const std::function<void(const std::string&)>& handler) {
    unsigned budget=128;
    while(budget-- && Serial.available()) {
        const char c=char(Serial.read());
        if(c=='\r') continue;
        if(c=='\n') {
            if(discard_) Serial.println("COMMAND_REJECTED line_too_long");
            else if(!line_.empty()) handler(line_);
            line_.clear(); discard_=false;
        } else if(!discard_) {
            if(line_.size()>=120 || c<' ' || c>'~') { line_.clear(); discard_=true; }
            else line_+=c;
        }
    }
}
