#pragma once
#include "ConfigStore.h"
#include "WiFiManager.h"
#include "BleScanner.h"
#include "SerialCommands.h"
#include "PhysicalFeedback.h"
#include "HostNetwork.h"
#include <memory>
class MainStateMachine {
public:
    void begin(bool healthCheckOnly = false);
    void tick();
private:
    void command(const std::string& line);
    void checkFeedbackExpiry();
    void showFeedback();
    void tickPaired();
    void tickLegacy();
    void completeNetwork();
    void clearPending();
    void submitPending(gravity::UploadKind kind, uint32_t generation);
    bool uploadDue(uint32_t now);
    ConfigStore config_;
    WiFiManager wifi_;
    GravityBleScanner scanner_;
    SerialCommands commands_;
    std::unique_ptr<gravity::EventQueue> queue_;
    PhysicalFeedback feedback_;
    HostNetwork network_;
    PhysicalFeedback::Controller::Request feedbackRequest_{};
    gravity::RetryBudget retries_;
    std::string pending_;
    size_t pendingCount_ = 0;
    bool pendingSent_ = false;
    uint32_t pendingGeneration_ = 0, pendingRevocation_ = 0, syncedRevocation_ = 0;
    uint32_t pairedObservedAt_ = 0;
    uint32_t pendingCapturedAt_ = 0, legacyCapturedAt_ = 0, pendingRevision_ = 0;
    uint32_t retryPauseAt_ = 0;
    bool retryPausing_ = false;
    bool configured_=false, wasConnected_=false, halted_=false, query_=true, manual_=false;
    bool healthCheckOnly_=false, healthCheckDone_=false, checkDue_=true;
    uint32_t checkedAt_=0, queriedAt_=0;
};
