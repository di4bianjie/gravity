#include "MainStateMachine.h"
#include "ApiClient.h"
#include <esp_system.h>
#ifdef GRAVITY_PHASE3_LAB
#include <atomic>
#include <esp_heap_caps.h>
#endif
#include <sstream>
namespace {
#ifdef GRAVITY_PHASE3_LAB
std::atomic<unsigned> allocFailures{0};
void allocationFailed(size_t, uint32_t, const char*) { ++allocFailures; }
#endif
const char* safeCode(const std::string& code) {
    static const char* known[]={"DEVICE_UNAUTHORIZED","DISCOVERY_DISABLED","EVENT_ID_CONFLICT",
        "INVALID_REQUEST","PAIR_SESSION_FORBIDDEN","DATABASE_FAILURE","INTERNAL_ERROR","DATABASE_BUSY","NOT_FOUND","METHOD_NOT_ALLOWED"};
    for(const char* item:known) if(code==item) return item;
    return "UNKNOWN_OR_MALFORMED";
}
const char* phaseName(PhysicalFeedback::Controller::Phase phase) {
    using Phase = PhysicalFeedback::Controller::Phase;
    switch (phase) {
        case Phase::Idle: return "idle";
        case Phase::Active: return "active";
        case Phase::Expired: return "expired";
        case Phase::Cleared: return "cleared";
    }
    return "unknown";
}
}
void MainStateMachine::begin(bool healthCheckOnly) {
#ifdef GRAVITY_PHASE3_LAB
    heap_caps_register_failed_alloc_callback(allocationFailed);
    Serial.printf("LAB_BOOT reset_reason=%d flash=%u psram=%u\n", int(esp_reset_reason()),
                  unsigned(ESP.getFlashChipSize()), unsigned(ESP.getPsramSize()));
#endif
    const bool feedbackTaskReady = feedback_.begin(true);
    delay(1000); // Allow USB serial to settle after setting the LED safe.
    if (!feedbackTaskReady) Serial.println("FEEDBACK_TASK_FAILED physical_output_off");
    healthCheckOnly_=healthCheckOnly;
    config_=ConfigStore::load();
    configured_=config_.validForHealth() && network_.begin(config_);
    if(healthCheckOnly_) {
        Serial.println("GRAVITY_HOST health_check_only=1 ble_disabled uploads_disabled");
        if(configured_) wifi_.begin(config_);
        else Serial.println("CONFIG_REQUIRED local secrets.h");
        return;
    }
    scanner_.begin(feedback_);
    // Hardware RNG is used after BLE starts its radio entropy source.
    char identity[59];
    snprintf(identity,sizeof(identity),"esp32-%06lx-%08lx%08lx%08lx%08lx",
        (unsigned long)(ESP.getEfuseMac()&0xffffff),
        (unsigned long)esp_random(),(unsigned long)esp_random(),
        (unsigned long)esp_random(),(unsigned long)esp_random());
    queue_.reset(new gravity::EventQueue(identity));
    Serial.println(scanner_.paired() ? "GRAVITY_HOST v2 feedback=PHYSICAL tokens_hidden" :
                                      "GRAVITY_HOST v1 feedback=PHYSICAL tokens_hidden");
    showFeedback();
    if(configured_) wifi_.begin(config_);
    else Serial.println("CONFIG_REQUIRED local secrets.h");
    if(config_.deviceToken.isEmpty()) Serial.println("DEVICE_TOKEN_REQUIRED before_upload");
}
void MainStateMachine::showFeedback() {
    const auto state = feedback_.status();
    Serial.printf("FEEDBACK confirmed=%s match_count=%d led=%s state=%s ttl_ms=%lu gpio=%s\n",
        state.confirmed?"true":"false",state.matchCount,state.led?"on":"off",
        phaseName(state.phase),static_cast<unsigned long>(state.remainingMs),state.gpio);
}
void MainStateMachine::checkFeedbackExpiry() {
    if (feedback_.takeExpiry()) {
        showFeedback();
        query_ = true;
    }
}
void MainStateMachine::command(const std::string& line) {
    std::istringstream in(line); std::string verb,hex,rssiText,extra; in>>verb;
#ifdef GRAVITY_PHASE3_LAB
    if (verb == "LAB" && (in >> hex) && !(in >> extra)) {
        if (hex == "WIFI_OFF" || hex == "WIFI_ON") wifi_.setLabWifi(hex == "WIFI_ON");
        else if (hex == "RESET_BEFORE" || hex == "RESET_AFTER") scanner_.armRevokeReset(hex == "RESET_AFTER");
        else if (hex == "DROP_REVOKE" || hex == "ALLOW_REVOKE") scanner_.suppressLabRevoke(hex == "DROP_REVOKE");
        else if (hex == "RESTART") { Serial.println("LAB_RESTART"); Serial.flush(); esp_restart(); }
        else { Serial.println("LAB_UNKNOWN"); return; }
        Serial.printf("LAB_COMMAND %s\n", hex.c_str());
        return;
    }
#endif
    if(verb=="INJECT" && (in>>hex>>rssiText) && !(in>>extra)) {
        if (scanner_.paired()) { Serial.println("COMMAND_REJECTED paired_scan_required"); return; }
        gravity::Token token{}; int rssi=0;
        if(gravity::fromHex(hex,token) && gravity::parseInteger(rssiText,-127,0,rssi) && queue_->push(token,rssi)) {
            if (queue_->size() == 1) legacyCapturedAt_ = millis();
            Serial.printf("TEST_INJECT queued=%u token_hidden\n",unsigned(queue_->size())); return;
        }
    } else if(verb=="STATUS" && !(in>>extra)) {
        Serial.printf("HOST_STATUS wifi=%s queued=%u halted=%s mode=%s\n",wifi_.connected()?"on":"off",
            unsigned(queue_->size()),halted_?"true":"false",manual_?"manual":"ble");
        if (scanner_.paired()) {
            const auto scan = scanner_.pairState();
            Serial.printf("BLE_PAIR_STATS rounds=%lu valid_rounds=%lu generation=%lu revoked=%lu\n",
                (unsigned long)scan.rounds, (unsigned long)scan.validRounds,
                (unsigned long)scan.generation, (unsigned long)scan.revoked);
        }
#ifdef GRAVITY_PHASE3_LAB
        Serial.printf("LAB_TASKS ble_stack=%u rgb_stack=%u alloc_failures=%u clock_ready=%d\n",
                      scanner_.scanStackLow(), feedback_.stackLow(), allocFailures.load(), WiFiManager::verifiedTime() != 0);
#endif
        showFeedback();
        return;
    } else if(verb=="RESUME" && !(in>>extra)) {
        halted_=false; retries_.reset(); retryPausing_=false; query_=true;
        Serial.println("UPLOAD_RESUMED eligible_pending_payload_preserved"); return;
    } else if(verb=="MANUAL" && !(in>>extra)) {
        manual_=true; Serial.println("MODE_MANUAL injection_is_not_ble"); return;
    } else if(verb=="SCAN" && !(in>>extra)) {
        manual_=false; Serial.println("MODE_BLE"); return;
    }
    Serial.println("COMMAND_REJECTED use INJECT/STATUS/RESUME/MANUAL/SCAN");
}

void MainStateMachine::clearPending() {
    pending_.clear();
    pendingCount_ = 0;
    pendingGeneration_ = 0;
    pendingRevocation_ = 0;
    pendingSent_ = false;
    ++pendingRevision_;
}

bool MainStateMachine::uploadDue(uint32_t now) {
    if (retryPausing_ && uint32_t(now - retryPauseAt_) >= 30000) retryPausing_ = false;
    return wifi_.connected() && network_.idle() && !halted_ && !retryPausing_ && retries_.due(now);
}

void MainStateMachine::submitPending(gravity::UploadKind kind, uint32_t generation) {
    HostNetwork::Work work;
    work.kind = kind;
    work.generation = generation;
    work.revision = pendingRevision_;
    work.capturedAt = pendingCapturedAt_;
    if (kind != gravity::UploadKind::Clear) feedbackRequest_ = feedback_.beginRequest(pendingSent_);
    if (network_.submit(work, pending_)) pendingSent_ = true;
}

void MainStateMachine::completeNetwork() {
    HostNetwork::Completion completion;
    if (!network_.take(completion)) return;
    const auto& work = completion.work;
    if (work.health) {
        const auto& health = completion.health;
        Serial.printf("HEALTH http=%d healthy=%s transport=%s\n", health.httpStatus,
                      health.healthy ? "true" : "false", gravity::http::failureName(health.failure));
        return;
    }

    const auto& result = completion.event;
    const bool current = work.revision == pendingRevision_;
    if (result.authenticatedRejection() && (current || result.reply.errorCode != "PAIR_SESSION_FORBIDDEN")) {
        feedback_.rejectAuthentication();
        halted_ = true;
    }
    if (!current) return;

    const auto action = result.action();
    if (work.kind != gravity::UploadKind::Clear) {
        bool applicable = action == gravity::Action::Success && wifi_.connected();
        if (work.kind == gravity::UploadKind::Observation) {
            const auto state = scanner_.pairState();
            applicable = applicable && gravity::mayApplyObservation(result.reply, work.generation, state.generation,
                                                                   work.capturedAt, millis());
        } else if (pendingCount_) {
            applicable = applicable && gravity::observationFresh(work.capturedAt, millis());
        }
        feedback_.finishRequest(feedbackRequest_, applicable ? result.reply : gravity::Reply{}, work.generation);
    }
    if (action == gravity::Action::Success) {
        if (work.kind == gravity::UploadKind::Clear) {
            syncedRevocation_ = work.generation;
            Serial.printf("BLE_REVOKE_SYNCED generation=%lu outcome=%d\n",
                          static_cast<unsigned long>(work.generation), int(result.outcome));
        } else {
            queue_->acknowledge(pendingCount_);
            query_ = false;
            queriedAt_ = millis();
            Serial.printf("UPLOAD_OK accepted=%d paired_match=%d\n", result.reply.accepted, result.reply.pairedMatch);
        }
        clearPending();
        retries_.reset();
        showFeedback();
        return;
    }
    Serial.printf("UPLOAD_ERROR http=%d code=%s transport=%s\n", result.wire.status,
                  safeCode(result.reply.errorCode), gravity::http::failureName(result.wire.failure));
    if (action == gravity::Action::Stop) {
        halted_ = true;
        Serial.println("UPLOAD_HALTED explicit_RESUME_required");
    } else if (!retries_.failed(millis())) {
        retryPausing_ = true;
        retryPauseAt_ = millis();
        retries_.reset();
    }
}

void MainStateMachine::tickPaired() {
    const auto state = scanner_.pairState();
    const uint32_t now = millis();
    if (state.revoked > syncedRevocation_ && state.revoked > pendingRevocation_) {
        queue_->acknowledge(queue_->size());
        clearPending();
        if (!gravity::serializeRevocation(scanner_.pairedToken(), state.revoked, pending_)) return;
        pendingRevocation_ = state.revoked;
        retries_.reset();
        retryPausing_ = false;
    } else if (pendingGeneration_ && (pendingGeneration_ != state.generation ||
                                      !gravity::observationFresh(pendingCapturedAt_, now))) {
        queue_->acknowledge(queue_->size());
        clearPending();
    }
    if (!uploadDue(now)) return;
    if (pending_.empty()) {
        gravity::Observation observation{};
        uint32_t capturedAt;
        if (!state.generation || manual_ || uint32_t(now - pairedObservedAt_) < 2000 ||
            !scanner_.takePairedObservation(state.generation, observation, capturedAt)) return;
        if (!queue_->push(observation.token, observation.rssi)) return;
        if (!gravity::serializeEvents(queue_->batch(), pending_, state.generation)) {
            queue_->acknowledge(queue_->size());
            return;
        }
        pendingGeneration_ = state.generation;
        pendingCapturedAt_ = capturedAt;
        pendingCount_ = 1;
        pairedObservedAt_ = now;
        Serial.printf("BLE_PAIR_OBSERVATION generation=%lu rssi=%d\n",
                      static_cast<unsigned long>(pendingGeneration_), observation.rssi);
    }
    if (pendingRevocation_) submitPending(gravity::UploadKind::Clear, pendingRevocation_);
    else submitPending(gravity::UploadKind::Observation, pendingGeneration_);
}

void MainStateMachine::tickLegacy() {
    const auto now = millis();
    if (queue_->size() && !gravity::observationFresh(legacyCapturedAt_, now)) {
        queue_->acknowledge(queue_->size());
        clearPending();
    }
    if (!uploadDue(now)) return;
    if (pending_.empty() && !queue_->size() && !query_ && !manual_) {
        const auto round = scanner_.scan();
        legacyCapturedAt_ = millis();
        for (const auto& observation : round.items) queue_->push(observation.token, observation.rssi);
        Serial.printf("BLE_ROUND unique=%u dropped=%u\n", unsigned(round.items.size()), round.dropped);
        if (!wifi_.connected()) return;
    }
    if (pending_.empty()) {
        if (!queue_->size() && !query_ && uint32_t(millis() - queriedAt_) < 10000) return;
        const auto batch = queue_->batch();
        if (!gravity::serializeEvents(batch, pending_)) {
            halted_ = true;
            Serial.println("UPLOAD_HALTED serialization");
            return;
        }
        pendingCount_ = batch.size();
        pendingCapturedAt_ = legacyCapturedAt_;
    }
    submitPending(gravity::UploadKind::Legacy, 0);
}

void MainStateMachine::tick() {
    if (!healthCheckOnly_) {
        commands_.tick([this](const std::string& line){command(line);});
        checkFeedbackExpiry();
    }
    if (!configured_) return;
    wifi_.tick(millis());
    const bool connected = wifi_.connected();
    if (connected && !wasConnected_) {
        checkDue_ = true;
        retryPausing_ = false;
        retries_.reset();
    }
    wasConnected_ = connected;

    // Consume the reply first; paired output also checks the generation under its own lock.
    completeNetwork();
    if (connected) {
        const bool ready = !config_.backendUrl.startsWith("https://") || WiFiManager::verifiedTime() != 0;
#ifdef GRAVITY_PHASE3_LAB
        static int previousClock = -1;
        if (previousClock != int(ready)) {
            Serial.println(ready ? "LAB_CLOCK_READY" : "LAB_CLOCK_WAIT");
            previousClock = int(ready);
        }
#endif
        if (!ready) return;
    }
    if (!healthCheckOnly_ && !config_.deviceToken.isEmpty()) {
        if (scanner_.paired()) tickPaired();
        else tickLegacy();
    }
    if (!connected || !network_.idle() || (healthCheckOnly_ && healthCheckDone_)) return;
    if (checkDue_ || uint32_t(millis() - checkedAt_) >= 30000) {
        HostNetwork::Work work;
        work.health = true;
        if (network_.submit(work)) {
            checkDue_ = false;
            healthCheckDone_ = true;
            checkedAt_ = millis();
        }
    }
}
