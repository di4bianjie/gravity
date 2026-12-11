#include "FeedbackLed.h"

#include <driver/gpio.h>

#if defined(GRAVITY_BEACON)
#if __has_include("beacon_led.local.h")
#include "beacon_led.local.h"
#endif
#elif !defined(GRAVITY_FEEDBACK_LED_GPIO) && __has_include("feedback_led.local.h")
#include "feedback_led.local.h"
#endif

#ifdef GRAVITY_FEEDBACK_LED_WS2812
#include <driver/rmt.h>
#ifndef GRAVITY_FEEDBACK_LED_GPIO
#error Set the verified WS2812 data GPIO before enabling the RGB driver.
#endif
#ifdef GRAVITY_FEEDBACK_LED_ACTIVE_HIGH
#error Select either WS2812 or a plain LED polarity.
#endif
#endif

#ifdef GRAVITY_FEEDBACK_LED_GPIO
namespace {
constexpr int kPin = GRAVITY_FEEDBACK_LED_GPIO;
static_assert((kPin >= 1 && kPin <= 18 && kPin != 3) ||
              kPin == 21 || kPin == 38 || kPin == 47 || kPin == 48,
              "Feedback pin conflicts with ESP32-S3 reserved pins or cannot output");
constexpr gpio_num_t kGpio = static_cast<gpio_num_t>(kPin);
#ifdef GRAVITY_FEEDBACK_LED_WS2812
constexpr rmt_channel_t kChannel = RMT_CHANNEL_0;
constexpr uint8_t kGreen = 16;

bool writeRgb(bool on) {
    // 10 MHz RMT clock. One WS2812 pixel uses GRB and latches on a long low.
    const uint32_t grb = on ? uint32_t{kGreen} << 16 : 0;
    rmt_item32_t frame[25]{};
    for (unsigned i = 0; i < 24; ++i) {
        const bool bit = grb & (uint32_t{1} << (23 - i));
        frame[i].level0 = 1;
        frame[i].duration0 = bit ? 8 : 4;
        frame[i].duration1 = bit ? 4 : 8;
    }
    frame[24].duration0 = 1500;
    frame[24].duration1 = 1500;
    return rmt_write_items(kChannel, frame, 25, true) == ESP_OK;
}
#else
#ifndef GRAVITY_FEEDBACK_LED_ACTIVE_HIGH
#error Set GRAVITY_FEEDBACK_LED_ACTIVE_HIGH to 1 or 0 after verifying the LED circuit.
#endif
static_assert(GRAVITY_FEEDBACK_LED_ACTIVE_HIGH == 0 || GRAVITY_FEEDBACK_LED_ACTIVE_HIGH == 1,
              "Feedback polarity must be 0 or 1");
constexpr bool kActiveHigh = GRAVITY_FEEDBACK_LED_ACTIVE_HIGH;
#endif
}
#endif

void FeedbackLed::begin() {
#ifdef GRAVITY_FEEDBACK_LED_WS2812
    rmt_config_t config = RMT_DEFAULT_CONFIG_TX(kGpio, kChannel);
    config.clk_div = 8;
    uint32_t clockHz = 0;
    if (rmt_config(&config) == ESP_OK &&
        rmt_get_counter_clock(kChannel, &clockHz) == ESP_OK && clockHz == 10000000 &&
        rmt_driver_install(kChannel, 0, 0) == ESP_OK) {
        ready_ = writeRgb(false);
        if (!ready_) rmt_driver_uninstall(kChannel);
    }
    fault_ = !ready_;
#elif defined(GRAVITY_FEEDBACK_LED_GPIO)
    // Preload the inactive latch while the pad is still an input.
    gpio_config_t config{};
    config.pin_bit_mask = uint64_t{1} << kPin;
    config.mode = GPIO_MODE_OUTPUT;
    config.pull_up_en = GPIO_PULLUP_DISABLE;
    config.pull_down_en = GPIO_PULLDOWN_DISABLE;
    config.intr_type = GPIO_INTR_DISABLE;
    ready_ = gpio_set_level(kGpio, !kActiveHigh) == ESP_OK && gpio_config(&config) == ESP_OK;
    fault_ = !ready_;
#endif
}

bool FeedbackLed::write(bool on) {
#ifdef GRAVITY_FEEDBACK_LED_GPIO
    if (!ready_ || (on_ == on && !fault_)) return true;
#ifdef GRAVITY_FEEDBACK_LED_WS2812
    const bool written = writeRgb(on);
#else
    const bool written = gpio_set_level(kGpio, on == kActiveHigh) == ESP_OK;
#endif
    fault_ = !written;
    if (written) on_ = on;
    return written;
#else
    (void)on;
    return true;
#endif
}

const char* FeedbackLed::level() const {
    if (fault_) return "fault";
    if (!ready_) return "disabled";
#ifdef GRAVITY_FEEDBACK_LED_WS2812
    return on_ ? "rgb_on" : "rgb_off";
#elif defined(GRAVITY_FEEDBACK_LED_GPIO)
    return on_ == kActiveHigh ? "high" : "low";
#else
    return "disabled";
#endif
}

bool FeedbackLed::isRgb() const {
#ifdef GRAVITY_FEEDBACK_LED_WS2812
    return true;
#else
    return false;
#endif
}
