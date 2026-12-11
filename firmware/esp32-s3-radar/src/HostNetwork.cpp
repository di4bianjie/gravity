#include "HostNetwork.h"
#include <esp_heap_caps.h>

bool HostNetwork::begin(const ConfigStore& config) {
    config_ = &config;
    return xTaskCreate(run, "gravity_net", 12288, this, 1, &task_) == pdPASS;
}

bool HostNetwork::submit(const Work& work, const std::string& payload) {
    if (!idle()) return false;
    result_ = {};
    result_.work = work;
    payload_ = payload;
    state_.store(Submitted);
    xTaskNotifyGive(task_);
    return true;
}

bool HostNetwork::take(Completion& completion) {
    if (state_.load() != Done) return false;
    completion = std::move(result_);
    state_.store(Idle);
    return true;
}

void HostNetwork::run(void* context) {
    auto& self = *static_cast<HostNetwork*>(context);
    ApiClient api(*self.config_);
    for (;;) {
        ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
        if (self.state_.load() != Submitted) continue;
        const auto work = self.result_.work;
        if (work.health) self.result_.health = api.health();
        else self.result_.event = api.postEvents(self.payload_, work.kind, work.generation, work.capturedAt);
        self.payload_.clear();
#ifdef GRAVITY_NET_DIAGNOSTICS
        constexpr auto internal = MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT;
        constexpr auto external = MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT;
        Serial.printf("NET_RESOURCE internal_free=%u internal_low=%u internal_largest=%u psram_free=%u psram_largest=%u net_stack_low=%u\n",
            unsigned(heap_caps_get_free_size(internal)), unsigned(heap_caps_get_minimum_free_size(internal)),
            unsigned(heap_caps_get_largest_free_block(internal)), unsigned(heap_caps_get_free_size(external)),
            unsigned(heap_caps_get_largest_free_block(external)), unsigned(uxTaskGetStackHighWaterMark(nullptr)));
#endif
        self.state_.store(Done);
    }
}
