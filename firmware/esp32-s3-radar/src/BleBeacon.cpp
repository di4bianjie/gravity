#include "BleBeacon.h"
#include <BLEDevice.h>
#include <esp_gap_ble_api.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
namespace {
constexpr uint32_t kRevokeBurstMs = 6000;
struct GapResult { esp_gap_ble_cb_event_t event; esp_bt_status_t status; };
QueueHandle_t results=nullptr;
void gapHandler(esp_gap_ble_cb_event_t event,esp_ble_gap_cb_param_t* param) {
    GapResult result{event,ESP_BT_STATUS_FAIL};
    if(event==ESP_GAP_BLE_ADV_DATA_RAW_SET_COMPLETE_EVT) result.status=param->adv_data_raw_cmpl.status;
    else if(event==ESP_GAP_BLE_ADV_START_COMPLETE_EVT) result.status=param->adv_start_cmpl.status;
    else if(event==ESP_GAP_BLE_ADV_STOP_COMPLETE_EVT) result.status=param->adv_stop_cmpl.status;
    else return;
    xQueueSend(results,&result,0);
}
bool waitFor(esp_gap_ble_cb_event_t expected) {
    GapResult result;
    const uint32_t started=millis();
    while(uint32_t(millis()-started)<2000) {
        if(xQueueReceive(results,&result,pdMS_TO_TICKS(20))==pdTRUE && result.event==expected)
            return result.status==ESP_BT_STATUS_SUCCESS;
    }
    return false;
}
}
void BleBeacon::begin() {
    results=xQueueCreate(6,sizeof(GapResult));
    if(!results) { Serial.println("FATAL beacon_queue"); abort(); }
    BLEDevice::init("");
    BLEDevice::setCustomGapHandler(gapHandler);
    if (gravity::loadPairKey(key_)) {
        ready_ = storage_.begin("gravity-pair", false);
        if (ready_) generation_ = storage_.getUInt("generation", 0);
    }
    Serial.println(ready_ ? "BEACON_PAIR_READY" : "BEACON_PAIR_CONFIG_REQUIRED");
}
bool BleBeacon::set(const gravity::Token& token,uint32_t seconds) {
    if(seconds<1 || seconds>1800 || !ready_ || token == key_ || token == gravity::Token{})
        return false;
    if (revoking_) {
        queuedToken_ = token;
        queuedSeconds_ = seconds;
        return true;
    }
    stop();
    if (generation_ == UINT32_MAX || storage_.putUInt("generation", generation_ + 1) != sizeof(generation_))
        return false;
    ++generation_;
    gravity::PairFrame frame{};
    if (!gravity::encodePair(frame, {gravity::PairEvent::Active, generation_}, key_, token, gravity::pairHmac) ||
        !advertise(frame.data(), frame.size(), 0x0140)) return false;
    token_ = token;
    revocableGeneration_ = generation_;
    lease_.set(seconds,millis());
    return true;
}

bool BleBeacon::advertise(uint8_t* data, size_t size, uint16_t interval) {
    xQueueReset(results);
    if(esp_ble_gap_config_adv_data_raw(data,size)!=ESP_OK ||
       !waitFor(ESP_GAP_BLE_ADV_DATA_RAW_SET_COMPLETE_EVT)) return false;
    esp_ble_adv_params_t params{};
    params.adv_int_min=interval; params.adv_int_max=interval;
    params.adv_type=ADV_TYPE_NONCONN_IND; params.own_addr_type=BLE_ADDR_TYPE_PUBLIC;
    params.channel_map=ADV_CHNL_ALL; params.adv_filter_policy=ADV_FILTER_ALLOW_SCAN_ANY_CON_ANY;
    if(esp_ble_gap_start_advertising(&params)!=ESP_OK) return false;
    if(!waitFor(ESP_GAP_BLE_ADV_START_COMPLETE_EVT)) {
        Serial.println("FATAL uncertain_advertising_state restarting"); ESP.restart(); return false;
    }
    broadcasting_=true;
    return true;
}
void BleBeacon::stop() {
    if(broadcasting_) {
        xQueueReset(results);
        if(esp_ble_gap_stop_advertising()!=ESP_OK || !waitFor(ESP_GAP_BLE_ADV_STOP_COMPLETE_EVT)) {
            Serial.println("FATAL cannot_confirm_advertising_stop restarting"); ESP.restart();
        }
    }
    broadcasting_=false; lease_.clear();
}
bool BleBeacon::clear() {
    queuedSeconds_ = 0;
    if (revoking_ || !revocableGeneration_) return true;
    stop();
    gravity::PairFrame frame{};
    revoking_ = gravity::encodePair(frame, {gravity::PairEvent::Revoke, revocableGeneration_}, key_, token_,
                                   gravity::pairHmac) && advertise(frame.data(), frame.size(), 0x00a0);
    revokeStarted_ = millis();
    return revoking_;
}
void BleBeacon::tick() {
    if (revoking_) {
        if (uint32_t(millis() - revokeStarted_) < kRevokeBurstMs) return;
        stop();
        revoking_ = false;
        Serial.println("BEACON_REVOKE_BURST_END");
        if (queuedSeconds_) {
            const auto seconds = queuedSeconds_;
            queuedSeconds_ = 0;
            Serial.println(set(queuedToken_, seconds) ? "BEACON_QUEUED_SET_STARTED" : "BEACON_QUEUED_SET_FAILED");
        }
        return;
    }
    if(broadcasting_ && !lease_.active(millis())) {
        stop(); Serial.println("BEACON_EXPIRED advertising_stopped");
    }
}
