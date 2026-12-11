#pragma once
#include "gpio.h"

enum rmt_channel_t { RMT_CHANNEL_0 };
struct rmt_config_t {
    gpio_num_t gpio_num;
    rmt_channel_t channel;
    uint8_t clk_div;
};
#define RMT_DEFAULT_CONFIG_TX(gpio, channel) {gpio, channel, 80}
struct rmt_item32_t {
    uint16_t level0;
    uint16_t duration0;
    uint16_t level1;
    uint16_t duration1;
};
esp_err_t rmt_config(const rmt_config_t*);
esp_err_t rmt_get_counter_clock(rmt_channel_t, uint32_t*);
esp_err_t rmt_driver_install(rmt_channel_t, unsigned, int);
esp_err_t rmt_driver_uninstall(rmt_channel_t);
esp_err_t rmt_write_items(rmt_channel_t, const rmt_item32_t*, int, bool);
