#include "BleScanner.h"
#include "GravityAdvertisementCodec.h"
#include <BLEDevice.h>
#include <BLEScan.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
namespace {
gravity::ScanRound roundData;
SemaphoreHandle_t roundMutex=nullptr;
bool collecting=false;
class Callbacks : public BLEAdvertisedDeviceCallbacks {
    void onResult(BLEAdvertisedDevice device) override {
        gravity::Token token{};
        static GravityV1Codec codec;
        if(!codec.decode(device.getPayload(),device.getPayloadLength(),token)) return;
        xSemaphoreTake(roundMutex,portMAX_DELAY);
        if(collecting) roundData.add(token,device.getRSSI());
        xSemaphoreGive(roundMutex);
    }
} callbacks;
}
void GravityBleScanner::begin() {
    roundMutex=xSemaphoreCreateMutex();
    if(!roundMutex) { Serial.println("FATAL scan_mutex"); abort(); }
    BLEDevice::init("");
    BLEScan* scan=BLEDevice::getScan();
    scan->setActiveScan(false);
    scan->setInterval(100);
    scan->setWindow(90);
    scan->setAdvertisedDeviceCallbacks(&callbacks,true,false);
}
gravity::ScanRound GravityBleScanner::scan() {
    xSemaphoreTake(roundMutex,portMAX_DELAY);
    roundData.clear(); collecting=true;
    xSemaphoreGive(roundMutex);
    BLEDevice::getScan()->start(2,false);
    xSemaphoreTake(roundMutex,portMAX_DELAY);
    collecting=false;
    auto result=roundData;
    xSemaphoreGive(roundMutex);
    BLEDevice::getScan()->clearResults();
    return result;
}
