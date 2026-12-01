#include "BleBeacon.h"
#include <BLEDevice.h>
#include <esp_gap_ble_api.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
namespace {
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
    ready_=true;
}
bool BleBeacon::set(const gravity::Token& token,uint32_t seconds) {
    if(seconds<1 || seconds>1800 || !ready_) return false;
    clear();
    lease_.set(seconds,millis());
    auto raw=gravity::encode(token);
    xQueueReset(results);
    if(esp_ble_gap_config_adv_data_raw(raw.data(),raw.size())!=ESP_OK ||
       !waitFor(ESP_GAP_BLE_ADV_DATA_RAW_SET_COMPLETE_EVT)) { lease_.clear(); return false; }
    if(!lease_.active(millis())) { lease_.clear(); return false; }
    esp_ble_adv_params_t params{};
    params.adv_int_min=0x0140; params.adv_int_max=0x0140;
    params.adv_type=ADV_TYPE_NONCONN_IND; params.own_addr_type=BLE_ADDR_TYPE_PUBLIC;
    params.channel_map=ADV_CHNL_ALL; params.adv_filter_policy=ADV_FILTER_ALLOW_SCAN_ANY_CON_ANY;
    if(esp_ble_gap_start_advertising(&params)!=ESP_OK) { lease_.clear(); return false; }
    if(!waitFor(ESP_GAP_BLE_ADV_START_COMPLETE_EVT)) {
        Serial.println("FATAL uncertain_advertising_state restarting"); ESP.restart(); return false;
    }
    broadcasting_=true;
    tick();
    return broadcasting_;
}
void BleBeacon::clear() {
    if(broadcasting_) {
        xQueueReset(results);
        if(esp_ble_gap_stop_advertising()!=ESP_OK || !waitFor(ESP_GAP_BLE_ADV_STOP_COMPLETE_EVT)) {
            Serial.println("FATAL cannot_confirm_advertising_stop restarting"); ESP.restart();
        }
    }
    broadcasting_=false; lease_.clear();
}
void BleBeacon::tick() {
    if(broadcasting_ && !lease_.active(millis())) {
        clear(); Serial.println("BEACON_EXPIRED advertising_stopped");
    }
}
