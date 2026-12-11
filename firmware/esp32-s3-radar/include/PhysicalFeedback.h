#pragma once

#include <GravityCore.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <freertos/task.h>
#include "FeedbackLed.h"

class PhysicalFeedback {
public:
    using Controller = gravity::FeedbackController;
    struct Status {
        bool confirmed;
        bool led;
        int matchCount;
        uint32_t remainingMs;
        Controller::Phase phase;
        const char* gpio;
    };

    bool begin(bool blinkRgb = false);
    Controller::Request beginRequest(bool replay = false);
    bool finishRequest(const Controller::Request& request, const gravity::Reply& reply, uint32_t generation = 0);
    void rejectAuthentication();
    void enablePairing() { paired_ = true; }
    void setPairedSession(uint32_t generation, uint32_t revoked = 0);
#ifdef GRAVITY_PHASE3_LAB
    unsigned stackLow() const { return outputTask_ ? uxTaskGetStackHighWaterMark(outputTask_) : 0; }
#endif
    bool takeExpiry();
    Status status();

private:
    static void runOutput(void* context);
    bool expireLocked(uint32_t now);

    StaticSemaphore_t lockStorage_{};
    SemaphoreHandle_t lock_ = nullptr;
    TaskHandle_t outputTask_ = nullptr;
    Controller controller_;
    FeedbackLed output_;
    bool expired_ = false;
    bool paired_ = false;
    bool blink_ = false;
    uint32_t blinkStartedAt_ = 0;
    uint32_t generation_ = 0;
#ifdef GRAVITY_PHASE3_LAB
    uint32_t labRevoke_ = 0, labStarted_ = 0, labDeadline_ = 0;
    bool labTtlExpired_ = false;
#endif
};
