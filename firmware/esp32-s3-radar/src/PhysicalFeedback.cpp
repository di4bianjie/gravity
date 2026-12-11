#include "PhysicalFeedback.h"
#include <algorithm>
#include <esp_timer.h>
#ifdef GRAVITY_PHASE3_LAB
#include <Arduino.h>
#endif

namespace {
constexpr TickType_t kOutputRetryTicks = pdMS_TO_TICKS(10) + 1;
constexpr uint32_t kBlinkPeriodMs = 1000;
constexpr uint32_t kBlinkOnMs = kBlinkPeriodMs / 2;

uint32_t nowMs() {
    return static_cast<uint32_t>(esp_timer_get_time() / 1000);
}
}

bool PhysicalFeedback::begin(bool blinkRgb) {
    output_.begin();
    blink_ = blinkRgb && output_.isRgb();
    lock_ = xSemaphoreCreateMutexStatic(&lockStorage_);
    // The worker can time out and turn off the LED while Host is inside
    // synchronous HTTP or BLE. RMT transfers run in task context.
    return xTaskCreate(runOutput, "gravity_led", 3072, this, 2, &outputTask_) == pdPASS;
}

PhysicalFeedback::Controller::Request PhysicalFeedback::beginRequest(bool replay) {
    xSemaphoreTake(lock_, portMAX_DELAY);
    const auto request = controller_.beginRequest(nowMs(), replay);
    xSemaphoreGive(lock_);
    return request;
}

bool PhysicalFeedback::finishRequest(const Controller::Request& request, const gravity::Reply& reply,
                                     uint32_t generation) {
    xSemaphoreTake(lock_, portMAX_DELAY);
    const uint32_t now = nowMs();
    const bool expired = expireLocked(now);
    const bool wasOn = controller_.led;
    const bool allowed = !paired_ || (generation != 0 && generation == generation_);
    const bool applied = controller_.finishRequest(request, allowed ? reply : gravity::Reply{}, now);
    if (applied) {
#ifdef GRAVITY_PHASE3_LAB
        if (controller_.led) labDeadline_ = now + controller_.remainingMs(now);
#endif
        expired_ = false;
        if (!wasOn && controller_.led) blinkStartedAt_ = now;
    }
    xSemaphoreGive(lock_);
    if (outputTask_ && (applied || expired)) xTaskNotifyGive(outputTask_);
    return applied;
}

void PhysicalFeedback::rejectAuthentication() {
    xSemaphoreTake(lock_, portMAX_DELAY);
    controller_.clear();
    expired_ = false;
    xSemaphoreGive(lock_);
    if (outputTask_) xTaskNotifyGive(outputTask_);
}

void PhysicalFeedback::setPairedSession(uint32_t generation, uint32_t revoked) {
    xSemaphoreTake(lock_, portMAX_DELAY);
    const bool changed = generation_ != generation;
#ifdef GRAVITY_PHASE3_LAB
    if (revoked) {
        labRevoke_ = revoked;
        labStarted_ = nowMs();
    }
#else
    (void)revoked;
#endif
    if (changed) {
        generation_ = generation;
        controller_.clear();
        expired_ = false;
    }
    xSemaphoreGive(lock_);
    if ((changed || revoked) && outputTask_) xTaskNotifyGive(outputTask_);
}

void PhysicalFeedback::runOutput(void* context) {
    auto& self = *static_cast<PhysicalFeedback*>(context);
    for (;;) {
        xSemaphoreTake(self.lock_, portMAX_DELAY);
        const uint32_t now = nowMs();
        self.expireLocked(now);
        bool on = self.controller_.led;
        uint32_t untilTransition = UINT32_MAX;
        if (on && self.blink_) {
            const uint32_t phase = (now - self.blinkStartedAt_) % kBlinkPeriodMs;
            self.blinkStartedAt_ = now - phase;
            on = phase < kBlinkOnMs;
            untilTransition = (on ? kBlinkOnMs : kBlinkPeriodMs) - phase;
        }
        const bool written = self.output_.write(on);
        const uint32_t remaining = self.controller_.remainingMs(nowMs());
        const TickType_t ticks = pdMS_TO_TICKS(std::min(remaining, untilTransition));
        // An active lease that elapsed during the write must wake again.
        TickType_t wait = self.controller_.led ? (ticks == 0 ? 1 : ticks) : portMAX_DELAY;
        if (!written && wait > kOutputRetryTicks) wait = kOutputRetryTicks;
#ifdef GRAVITY_PHASE3_LAB
        const auto revoke = !on && written ? self.labRevoke_ : 0;
        const bool ttl = !on && written && self.labTtlExpired_;
        const uint32_t clearLag = nowMs() - self.labStarted_;
        const uint32_t ttlLag = nowMs() - self.labDeadline_;
        if (revoke) self.labRevoke_ = 0;
        if (ttl) self.labTtlExpired_ = false;
#endif
        xSemaphoreGive(self.lock_);
#ifdef GRAVITY_PHASE3_LAB
        if (revoke) Serial.printf("LAB_DRIVER_OFF clear=%lu lag_ms=%lu\n", (unsigned long)revoke, (unsigned long)clearLag);
        if (ttl) Serial.printf("LAB_DRIVER_OFF ttl=1 lag_ms=%lu\n", (unsigned long)ttlLag);
#endif
        ulTaskNotifyTake(pdTRUE, wait);
    }
}

bool PhysicalFeedback::expireLocked(uint32_t now) {
    if (!controller_.expire(now)) return false;
    if (paired_) controller_.invalidateRequest();
#ifdef GRAVITY_PHASE3_LAB
    labTtlExpired_ = true;
#endif
    expired_ = true;
    return true;
}

bool PhysicalFeedback::takeExpiry() {
    xSemaphoreTake(lock_, portMAX_DELAY);
    const bool changed = expireLocked(nowMs());
    const bool expired = expired_;
    expired_ = false;
    xSemaphoreGive(lock_);
    if (changed && outputTask_) xTaskNotifyGive(outputTask_);
    return expired;
}

PhysicalFeedback::Status PhysicalFeedback::status() {
    xSemaphoreTake(lock_, portMAX_DELAY);
    const uint32_t now = nowMs();
    const Status status{controller_.confirmed, controller_.led, controller_.matchCount,
                        controller_.remainingMs(now), controller_.phase(), output_.level()};
    xSemaphoreGive(lock_);
    return status;
}
