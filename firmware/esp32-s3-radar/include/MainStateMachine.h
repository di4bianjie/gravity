#pragma once
#include "ConfigStore.h"
#include "WiFiManager.h"
#include "BleScanner.h"
#include "SerialCommands.h"
#include <memory>
class MainStateMachine {
public:
    void begin(bool healthCheckOnly = false);
    void tick();
private:
    void command(const std::string& line);
    void clearFeedback();
    void showFeedback();
    ConfigStore config_;
    WiFiManager wifi_;
    GravityBleScanner scanner_;
    SerialCommands commands_;
    std::unique_ptr<gravity::EventQueue> queue_;
    gravity::FeedbackController feedback_;
    gravity::RetryBudget retries_;
    std::string pending_;
    size_t pendingCount_ = 0;
    bool configured_=false, wasConnected_=false, halted_=false, query_=true, manual_=false;
    bool healthCheckOnly_=false, healthCheckDone_=false;
    uint32_t checkedAt_=0, queriedAt_=0;
};
