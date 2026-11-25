#include "MainStateMachine.h"
#include "ApiClient.h"
#include <esp_system.h>
#include <sstream>
namespace {
const char* safeCode(const std::string& code) {
    static const char* known[]={"DEVICE_UNAUTHORIZED","DISCOVERY_DISABLED","EVENT_ID_CONFLICT",
        "INVALID_REQUEST","DATABASE_FAILURE","INTERNAL_ERROR","DATABASE_BUSY","NOT_FOUND","METHOD_NOT_ALLOWED"};
    for(const char* item:known) if(code==item) return item;
    return "UNKNOWN_OR_MALFORMED";
}
}
void MainStateMachine::begin(bool healthCheckOnly) {
    healthCheckOnly_=healthCheckOnly;
    config_=ConfigStore::load();
    configured_=config_.validForHealth();
    if(healthCheckOnly_) {
        Serial.println("GRAVITY_HOST health_check_only=1 ble_disabled uploads_disabled");
        if(configured_) wifi_.begin(config_);
        else Serial.println("CONFIG_REQUIRED local secrets.h");
        return;
    }
    scanner_.begin();
    // Hardware RNG is used after BLE starts its radio entropy source.
    char identity[59];
    snprintf(identity,sizeof(identity),"esp32-%06lx-%08lx%08lx%08lx%08lx",
        (unsigned long)(ESP.getEfuseMac()&0xffffff),
        (unsigned long)esp_random(),(unsigned long)esp_random(),
        (unsigned long)esp_random(),(unsigned long)esp_random());
    queue_.reset(new gravity::EventQueue(identity));
    Serial.println("GRAVITY_HOST v1 feedback=SERIAL_ONLY tokens_hidden");
    if(configured_) wifi_.begin(config_);
    else Serial.println("CONFIG_REQUIRED local secrets.h");
    if(config_.deviceToken.isEmpty()) Serial.println("DEVICE_TOKEN_REQUIRED before_upload");
}
void MainStateMachine::showFeedback() {
    Serial.printf("FEEDBACK confirmed=%s match_count=%d led=%s\n",
        feedback_.confirmed?"true":"false",feedback_.matchCount,feedback_.led?"on":"off");
}
void MainStateMachine::clearFeedback() {
    if(feedback_.confirmed || feedback_.led) { feedback_.clear(); showFeedback(); }
}
void MainStateMachine::command(const std::string& line) {
    std::istringstream in(line); std::string verb,hex,rssiText,extra; in>>verb;
    if(verb=="INJECT" && (in>>hex>>rssiText) && !(in>>extra)) {
        gravity::Token token{}; int rssi=0;
        if(gravity::fromHex(hex,token) && gravity::parseInteger(rssiText,-127,0,rssi) && queue_->push(token,rssi)) {
            Serial.printf("TEST_INJECT queued=%u token_hidden\n",unsigned(queue_->size())); return;
        }
    } else if(verb=="STATUS" && !(in>>extra)) {
        Serial.printf("HOST_STATUS wifi=%s queued=%u halted=%s mode=%s\n",wifi_.connected()?"on":"off",
            unsigned(queue_->size()),halted_?"true":"false",manual_?"manual":"ble"); showFeedback(); return;
    } else if(verb=="RESUME" && !(in>>extra)) {
        halted_=false; retries_.reset(); query_=true;
        Serial.println("UPLOAD_RESUMED original_pending_payload_preserved"); return;
    } else if(verb=="MANUAL" && !(in>>extra)) {
        manual_=true; Serial.println("MODE_MANUAL injection_is_not_ble"); return;
    } else if(verb=="SCAN" && !(in>>extra)) {
        manual_=false; Serial.println("MODE_BLE"); return;
    }
    Serial.println("COMMAND_REJECTED use INJECT/STATUS/RESUME/MANUAL/SCAN");
}
void MainStateMachine::tick() {
    if(healthCheckOnly_) {
        if(!configured_) return;
        wifi_.tick(millis());
        if(!healthCheckDone_ && wifi_.connected()) {
            ApiClient api(config_.backendUrl);
            api.health(true);
            healthCheckDone_=true; // One attempt per boot, including a failed attempt.
        }
        return;
    }
    commands_.tick([this](const std::string& line){command(line);});
    if(feedback_.expire(millis())) { showFeedback(); query_=true; }
    if(!configured_) return;
    wifi_.tick(millis());
    if(!wifi_.connected()) { clearFeedback(); wasConnected_=false; return; }
    const bool reconnected=!wasConnected_; wasConnected_=true;
    if(reconnected || uint32_t(millis()-checkedAt_)>=10000) {
        clearFeedback();
        ApiClient api(config_.backendUrl);
        auto health=api.health(); checkedAt_=millis();
        Serial.printf("HEALTH http=%d healthy=%s\n",health.httpStatus,health.healthy?"true":"false");
        if(!health.healthy) clearFeedback();
    }
    if(halted_ || config_.deviceToken.isEmpty()) return;
    if(feedback_.expiresWithin(millis(),2500)) { clearFeedback(); query_=true; }
    if(pending_.empty() && queue_->size()==0 && !query_ && !manual_) {
        auto round=scanner_.scan();
        for(const auto& observation:round.items) queue_->push(observation.token,observation.rssi);
        Serial.printf("BLE_ROUND unique=%u dropped=%u\n",unsigned(round.items.size()),round.dropped);
        if(feedback_.expire(millis())) { showFeedback(); query_=true; }
        commands_.tick([this](const std::string& line){command(line);});
        if(!wifi_.connected()) { clearFeedback(); return; }
    }
    if(pending_.empty()) {
        const bool refresh=query_ || uint32_t(millis()-queriedAt_)>=10000;
        if(!queue_->size() && !refresh) return;
        const auto batch=queue_->batch();
        if(!gravity::serializeEvents(batch,pending_)) {
            clearFeedback(); halted_=true; Serial.println("UPLOAD_HALTED serialization"); return;
        }
        pendingCount_=batch.size(); retries_.reset();
    }
    if(!retries_.due(millis())) return;
    // Invalidate displayed confirmation before a potentially blocking network call.
    clearFeedback();
    ApiClient api(config_.backendUrl);
    const auto result=api.postEvents(pending_,config_.deviceToken);
    const auto action=gravity::classify(result.httpStatus,result.reply);
    if(action==gravity::Action::Success) {
        queue_->acknowledge(pendingCount_);
        pending_.clear(); pendingCount_=0; retries_.reset(); query_=false; queriedAt_=millis();
        feedback_.apply(result.reply,millis());
        Serial.printf("UPLOAD_OK accepted=%d match_count=%d ttl_seconds=%lu\n",result.reply.accepted,
            result.reply.matchCount,(unsigned long)result.reply.ttlSeconds); showFeedback();
    } else {
        Serial.printf("UPLOAD_ERROR http=%d code=%s\n",result.httpStatus,safeCode(result.reply.errorCode));
        if(action==gravity::Action::Stop || !retries_.failed(millis())) {
            halted_=true;
            Serial.println("UPLOAD_HALTED explicit_RESUME_required payload_preserved");
        } else Serial.printf("UPLOAD_RETRY failure=%u payload_preserved\n",retries_.attempts());
    }
}
