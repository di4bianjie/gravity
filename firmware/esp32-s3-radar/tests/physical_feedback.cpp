#include <GravityCore.h>
#include "PhysicalFeedback.h"
#include <driver/gpio.h>
#include <driver/rmt.h>
#include <cstdlib>
#include <iostream>
#include <sstream>
#include <vector>

namespace {
int passed = 0;
uint64_t clockUs = 0;
TickType_t nextWait = 0;
bool taskFails = false;
bool failOutputOnce = false;
void (*taskEntry)(void*) = nullptr;
void* taskContext = nullptr;
struct TaskWait {};
std::vector<uint32_t> gpioWrites;
std::vector<char> gpioOperations;

void check(bool condition, const char* label) {
    if (!condition) {
        std::cerr << "FAIL " << label << '\n';
        std::exit(1);
    }
    ++passed;
    std::cout << "PASS " << label << '\n';
}

gravity::Reply active(uint32_t seconds) {
    gravity::Reply reply;
    reply.valid = true;
    reply.accepted = 1;
    reply.matchCount = 1;
    reply.led = true;
    reply.ttlSeconds = seconds;
    return reply;
}

gravity::Reply parse(const char* body) {
    std::istringstream stream(body);
    return gravity::parseReply(stream, 200);
}

gravity::Reply cleared() {
    return parse(R"({"accepted":0,"feedback":{"match_count":0,"led":"off"},"ttl_seconds":0})");
}

void setTime(uint64_t ms) { clockUs = ms * 1000; }
void runWorker(uint64_t ms) {
    setTime(ms);
    try {
        taskEntry(taskContext);
    } catch (const TaskWait&) {
        return;
    }
    std::abort();
}

esp_err_t recordWrite(uint32_t level) {
    if (failOutputOnce) {
        failOutputOnce = false;
        return -1;
    }
    gpioWrites.push_back(level);
    return ESP_OK;
}
}

int64_t esp_timer_get_time() { return static_cast<int64_t>(clockUs); }
BaseType_t xTaskCreate(void (*entry)(void*), const char*, uint32_t, void* context, unsigned, TaskHandle_t* handle) {
    if (taskFails) return 0;
    taskEntry = entry;
    *handle = taskContext = context;
    return pdPASS;
}
void xTaskNotifyGive(TaskHandle_t task) {
    if (task != taskContext) std::abort();
    runWorker(clockUs / 1000);
}
uint32_t ulTaskNotifyTake(BaseType_t, TickType_t wait) {
    nextWait = wait;
    throw TaskWait{};
}
esp_err_t gpio_config(const gpio_config_t*) {
    gpioOperations.push_back('c');
    return ESP_OK;
}
esp_err_t gpio_set_level(gpio_num_t, uint32_t level) {
    gpioOperations.push_back('w');
    return recordWrite(level);
}

esp_err_t rmt_config(const rmt_config_t* config) {
    if (config->gpio_num != 4 || config->clk_div != 8) std::abort();
    gpioOperations.push_back('r');
    return ESP_OK;
}
esp_err_t rmt_get_counter_clock(rmt_channel_t, uint32_t* clock) { *clock = 10000000; return ESP_OK; }
esp_err_t rmt_driver_install(rmt_channel_t, unsigned, int) { return ESP_OK; }
esp_err_t rmt_driver_uninstall(rmt_channel_t) { return ESP_OK; }
esp_err_t rmt_write_items(rmt_channel_t, const rmt_item32_t* items, int count, bool wait) {
    if (!wait || count != 25 || items[24].level0 || items[24].level1 ||
        items[24].duration0 + items[24].duration1 < 3000) std::abort();
    uint32_t grb = 0;
    for (int i = 0; i < 24; ++i) {
        const auto& bit = items[i];
        if (bit.level0 != 1 || bit.level1 != 0 || bit.duration0 + bit.duration1 != 12 ||
            (bit.duration0 != 4 && bit.duration0 != 8)) std::abort();
        grb = (grb << 1) | (bit.duration0 == 8);
    }
    if (grb != 0 && grb != 0x100000) std::abort();
    gpioOperations.push_back('b');
    return recordWrite(grb != 0);
}

static void testController() {
    using Controller = gravity::FeedbackController;
    gravity::FeedbackController feedback;
    check(!feedback.confirmed && !feedback.led, "IDLE starts off");
    feedback.apply(active(2), 100);
    check(feedback.confirmed && feedback.led, "valid feedback turns on");
    feedback.apply(gravity::Reply{}, 200);
    check(feedback.confirmed && feedback.led, "invalid HTTP result preserves a live lease");
    check(!feedback.expire(2099) && feedback.led, "failed HTTP leaves old deadline intact");
    check(feedback.expire(2100) && !feedback.led, "expired lease turns off");

    auto request = feedback.beginRequest(2500);
    check(feedback.finishRequest(request, active(3), 2600) && feedback.remainingMs(2900) == 2600,
          "remaining TTL uses the request's monotonic start");
    check(!feedback.finishRequest(request, active(60), 2900) && feedback.remainingMs(2900) == 2600,
          "repeated response cannot refresh the deadline");
    auto old = feedback.beginRequest(3000);
    auto fresh = feedback.beginRequest(3010);
    check(feedback.finishRequest(fresh, cleared(), 3020) && !feedback.led && feedback.confirmed &&
          feedback.phase() == Controller::Phase::Cleared, "valid CLEAR immediately switches off");
    check(!feedback.finishRequest(old, active(60), 3030) && !feedback.led,
          "out-of-order response cannot override CLEAR");
    request = feedback.beginRequest(3100);
    check(!feedback.finishRequest(request, active(1), 4100) && !feedback.led,
          "positive response delivered at its lease boundary is ignored");
    request = feedback.beginRequest(4200);
    feedback.clear();
    check(!feedback.finishRequest(request, active(60), 4250) && !feedback.led,
          "explicit local invalidation cancels in-flight response");

    request = feedback.beginRequest(UINT32_MAX - 499);
    check(feedback.finishRequest(request, active(1), 100) && feedback.remainingMs(499) == 1,
          "request age and lease countdown handle clock wrap");
    check(feedback.expire(500) && feedback.phase() == Controller::Phase::Expired,
          "lease expires once across clock wrap");

    request = feedback.beginRequest(1000);
    check(feedback.finishRequest(request, active(4), 1000), "new observation after expiry is accepted");
    request = feedback.beginRequest(4000);
    const auto duplicate = parse(R"({"accepted":0,"feedback":{"match_count":1,"led":"on"},"ttl_seconds":1})");
    check(feedback.finishRequest(request, duplicate, 4100) && feedback.remainingMs(4100) == 900,
          "duplicate event uses server remaining TTL, not the full observation window");
    check(feedback.expire(5000), "duplicate event does not postpone the observation deadline");

    request = feedback.beginRequest(5100);
    check(feedback.finishRequest(request, active(2), 5100), "original upload starts a lease");
    request = feedback.beginRequest(6100, true);
    check(feedback.finishRequest(request, duplicate, 6100) && feedback.remainingMs(6100) == 1000,
          "duplicate replay with unchanged TTL keeps the existing deadline");
    auto unagedDuplicate = duplicate;
    unagedDuplicate.ttlSeconds = 2;
    request = feedback.beginRequest(6200, true);
    check(feedback.finishRequest(request, unagedDuplicate, 6200) && feedback.remainingMs(6200) == 900,
          "duplicate replay cannot push out the existing deadline");
    request = feedback.beginRequest(7100, true);
    check(!feedback.finishRequest(request, unagedDuplicate, 7200) && !feedback.led,
          "duplicate replay cannot relight an expired output");
    request = feedback.beginRequest(7300, true);
    check(feedback.finishRequest(request, active(2), 7300) && feedback.led,
          "retry that first reaches the server can start a fresh lease");
    request = feedback.beginRequest(7400, true);
    check(feedback.finishRequest(request, cleared(), 7400) && !feedback.led,
          "explicit clear still applies to a replay");

    gravity::FeedbackController rebooted;
    check(rebooted.phase() == Controller::Phase::Idle && !rebooted.led && rebooted.remainingMs(5000) == 0,
          "reboot starts with no old feedback");
}

static void testOutputWorker() {
    PhysicalFeedback feedback;
    check(feedback.begin(), "output worker starts separately from Host loop");
    runWorker(0);
    check(nextWait == portMAX_DELAY, "idle worker waits for a state change");
#ifdef GRAVITY_FEEDBACK_LED_WS2812
    check(gpioOperations == std::vector<char>{'r', 'b'} && gpioWrites == std::vector<uint32_t>{0},
          "RGB driver starts by sending a black frame");
    const char* off = "rgb_off";
#else
    check(gpioOperations == std::vector<char>{'w', 'c'} && gpioWrites == std::vector<uint32_t>{0},
          "active-high GPIO is latched low before being configured for output");
    const char* off = "low";
#endif

    setTime(100);
    auto request = feedback.beginRequest();
    setTime(150);
    const auto parsed = parse(R"({"accepted":1,"feedback":{"match_count":1,"led":"on"},"ttl_seconds":2})");
    check(feedback.finishRequest(request, parsed) && gpioWrites == std::vector<uint32_t>{0, 1},
          "parsed HTTP response activates the production output adapter");
    check(nextWait == 1950, "worker schedules the monotonic lease deadline");
    setTime(300);
    request = feedback.beginRequest();
    runWorker(499);
    check(gpioWrites == std::vector<uint32_t>{0, 1}, "network request in flight makes no GPIO writes");
    check(!feedback.finishRequest(request, {}) && gpioWrites == std::vector<uint32_t>{0, 1},
          "network error makes no GPIO writes");

    setTime(1800);
    request = feedback.beginRequest();
    runWorker(2099);
    check(gpioWrites.back() == 1, "blocked Host preserves GPIO through the last valid millisecond");
    runWorker(2100);
    check(gpioWrites == std::vector<uint32_t>{0, 1, 0},
          "worker switches output off during a blocked Host request");
    check(feedback.takeExpiry() && !feedback.takeExpiry(), "Host consumes one expiry notification");
    setTime(2800);
    check(!feedback.finishRequest(request, active(1)) && gpioWrites.back() == 0,
          "expired HTTP response produces no new light pulse");

    for (uint32_t i = 0; i < 20; ++i) {
        setTime(3000 + i * 100);
        if (!feedback.finishRequest(feedback.beginRequest(), active(2)) || gpioWrites.back() != 1) std::abort();
        const size_t writesWhenOn = gpioWrites.size();
        if (!feedback.finishRequest(feedback.beginRequest(), active(2)) || gpioWrites.size() != writesWhenOn) std::abort();
        if (!feedback.finishRequest(feedback.beginRequest(), cleared()) || gpioWrites.back() != 0) std::abort();
        runWorker(3020 + i * 100);
        if (gpioWrites.size() != writesWhenOn + 1) std::abort();
    }
    check(gpioWrites.size() == 43 && feedback.status().phase == PhysicalFeedback::Controller::Phase::Cleared,
          "twenty activation and CLEAR cycles each emit exactly two GPIO edges");

    setTime(6000);
    check(feedback.finishRequest(feedback.beginRequest(), active(1)) && gpioWrites.back() == 1,
          "output reactivates before simulated driver failure");
    failOutputOnce = true;
    runWorker(7000);
    check(gpioWrites.back() == 1 && std::string(feedback.status().gpio) == "fault" && nextWait == 11,
          "failed shutdown is reported and scheduled for retry");
    runWorker(7011);
    check(gpioWrites.back() == 0 && std::string(feedback.status().gpio) == off,
          "worker retries shutdown even after the lease has expired");

    PhysicalFeedback noWorker;
    taskFails = true;
    check(!noWorker.begin() && gpioWrites.back() == 0, "worker start failure keeps output in safe shutdown");
    const auto writesBefore = gpioWrites.size();
    check(noWorker.finishRequest(noWorker.beginRequest(), active(60)) && gpioWrites.size() == writesBefore &&
          std::string(noWorker.status().gpio) == off, "logical feedback cannot drive output without an expiry worker");
}

int main() {
    testController();
    testOutputWorker();
    taskFails = false;
    PhysicalFeedback paired;
    check(paired.begin(), "paired feedback worker starts");
    paired.enablePairing();
    paired.setPairedSession(17);
    setTime(8000);
    check(paired.finishRequest(paired.beginRequest(), active(2), 17) && gpioWrites.back() == 1,
          "paired current generation lights output");
    const auto blockedHttp = paired.beginRequest();
    paired.setPairedSession(0);
    check(gpioWrites.back() == 0, "BLE CLEAR turns output off before HTTP returns");
    check(!paired.finishRequest(blockedHttp, active(60), 17) && gpioWrites.back() == 0,
          "HTTP reply in flight cannot relight revoked generation");
    paired.setPairedSession(18);
    check(!paired.finishRequest(paired.beginRequest(), active(60), 17) && gpioWrites.back() == 0,
          "stale buffered observation cannot relight newer session");
    check(paired.finishRequest(paired.beginRequest(), active(2), 18) && gpioWrites.back() == 1,
          "fresh observation lights new generation");
    check(!paired.finishRequest(paired.beginRequest(), {}, 18) && gpioWrites.back() == 1,
          "network failure alone preserves lease");
    setTime(9900);
    const auto pendingAtExpiry = paired.beginRequest();
    runWorker(10000);
    check(gpioWrites.back() == 0 && paired.takeExpiry(), "lost BLE CLEAR still expires naturally");
    check(!paired.finishRequest(pendingAtExpiry, active(60), 18) && gpioWrites.back() == 0,
          "paired TTL expiry invalidates in-flight success even in the same generation");
    setTime(10100);
    check(paired.finishRequest(paired.beginRequest(), active(2), 18), "current match receives a fresh lease");
    check(!paired.finishRequest(paired.beginRequest(), {}, 18), "network goes offline before CLEAR");
    paired.setPairedSession(0);
    check(gpioWrites.back() == 0, "BLE CLEAR also turns output off while offline");
#ifdef GRAVITY_FEEDBACK_LED_WS2812
    PhysicalFeedback blinking;
    check(blinking.begin(true), "RGB blink worker starts");
    setTime(11000);
    check(blinking.finishRequest(blinking.beginRequest(), active(3)) &&
          gpioWrites.back() == 1 && nextWait == 500, "green starts on for 500 ms");
    setTime(11200);
    check(blinking.finishRequest(blinking.beginRequest(), active(3)) && nextWait == 300,
          "confirmed refresh preserves blink phase");
    runWorker(11500);
    check(gpioWrites.back() == 0 && nextWait == 500, "green turns off at half a period");
    runWorker(12000);
    check(gpioWrites.back() == 1 && nextWait == 500, "green toggles back on at one second");
    const auto unauthenticated = blinking.beginRequest();
    blinking.rejectAuthentication();
    check(gpioWrites.back() == 0 && nextWait == portMAX_DELAY &&
          !blinking.finishRequest(unauthenticated, active(3)),
          "authentication rejection turns off and invalidates the in-flight response");
    setTime(13000);
    check(blinking.finishRequest(blinking.beginRequest(), active(1)), "valid lease can start again");
    runWorker(13500);
    runWorker(14000);
    check(gpioWrites.back() == 0 && blinking.takeExpiry() && nextWait == portMAX_DELAY,
          "TTL wins over the next scheduled green pulse");
#endif
    std::cout << "PASS total=" << passed << " (physical feedback)\n";
}
