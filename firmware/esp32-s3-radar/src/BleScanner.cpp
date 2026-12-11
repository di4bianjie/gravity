#include "BleScanner.h"
#include "GravityAdvertisementCodec.h"
#include "BlePairing.h"
#include "PhysicalFeedback.h"
#include "PairCheckpoint.h"
#include <BLEDevice.h>
#include <BLEScan.h>
#include <nvs.h>
#ifdef GRAVITY_PHASE3_LAB
#include <atomic>
#include <esp_system.h>
#endif
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <freertos/task.h>
namespace {
gravity::ScanRound roundData;
SemaphoreHandle_t roundMutex=nullptr;
bool collecting=false;
bool usePairing = false;
bool hasObservation = false;
bool pairedRoundSawBeacon = false;
uint32_t pairedRounds = 0;
uint32_t validPairedRounds = 0;
int observedRssi = 0;
uint32_t observedAt = 0;
gravity::Token pairKey{}, pairToken{};
gravity::PairCheckpoint checkpoint;
nvs_handle_t storage;
char checkpointKey[16]{};
PhysicalFeedback* feedbackOutput = nullptr;
#ifdef GRAVITY_PHASE3_LAB
std::atomic<int> resetOnRevoke{0};
std::atomic<int> labRevokeFilter{0};
TaskHandle_t scanTask = nullptr;
#endif

#ifdef GRAVITY_BLE_SESSION_TOKEN_HEX
bool restorePair() {
    if (!gravity::loadPairKey(pairKey) || !gravity::fromHex(GRAVITY_BLE_SESSION_TOKEN_HEX, pairToken) ||
        pairToken == pairKey || pairToken == gravity::Token{}) return false;
    uint8_t tag[32];
    if (!gravity::pairHmac(pairKey, pairToken.data(), pairToken.size(), tag)) return false;
    // NVS keys are at most 15 bytes. The 60-bit tag binds the record to this test session and pair key.
    static const char hex[] = "0123456789abcdef";
    for (size_t i = 0; i < 15; ++i) checkpointKey[i] = hex[(tag[i/2] >> (i%2 ? 0 : 4)) & 15];
    if (nvs_open("gravity-pair", NVS_READWRITE, &storage) != ESP_OK) return false;
    uint64_t saved = 0;
    auto rc = nvs_get_u64(storage, checkpointKey, &saved);
#ifdef GRAVITY_IMPORT_SPRINT5_CHECKPOINT
    // Operator opt-in is valid only when the previous image used the same pair key and session token.
    if (rc == ESP_ERR_NVS_NOT_FOUND) {
        rc = nvs_get_u64(storage, "checkpoint", &saved);
        if (rc == ESP_OK && (nvs_set_u64(storage, checkpointKey, saved) != ESP_OK || nvs_commit(storage) != ESP_OK))
            return false;
    }
#endif
    return (rc == ESP_OK || rc == ESP_ERR_NVS_NOT_FOUND) && checkpoint.restore(saved);
}
#endif

void pairedResult(BLEAdvertisedDevice& device) {
    gravity::PairMessage message{};
    if (!gravity::decodePair(device.getPayload(), device.getPayloadLength(), pairKey, pairToken,
                             gravity::pairHmac, message)) return;
#ifdef GRAVITY_PHASE3_LAB
    if (message.event == gravity::PairEvent::Revoke && labRevokeFilter.load()) {
        if (labRevokeFilter.exchange(2) == 1) Serial.println("LAB_REVOKE_SUPPRESSED");
        return;
    }
#endif
    xSemaphoreTake(roundMutex, portMAX_DELAY);
    if (checkpoint.prepare(message)) {
        hasObservation = false;
        // Invalidate pending HTTP replies and wake the output before writing flash.
        const uint32_t revocation = message.event == gravity::PairEvent::Revoke ? message.generation : 0;
        feedbackOutput->setPairedSession(0, revocation);
        const auto candidate = checkpoint.candidate();
        xSemaphoreGive(roundMutex);
#ifdef GRAVITY_PHASE3_LAB
        const int fault = revocation ? resetOnRevoke.exchange(0) : 0;
        if (fault == 1) { Serial.println("LAB_RESET_BEFORE_NVS"); Serial.flush(); esp_restart(); }
#endif
        const bool saved = nvs_set_u64(storage, checkpointKey, candidate) == ESP_OK && nvs_commit(storage) == ESP_OK;
#ifdef GRAVITY_PHASE3_LAB
        if (fault == 2 && saved) { Serial.println("LAB_RESET_AFTER_NVS"); Serial.flush(); esp_restart(); }
#endif
        xSemaphoreTake(roundMutex, portMAX_DELAY);
        checkpoint.commit(saved);
        if (saved) feedbackOutput->setPairedSession(checkpoint.active());
        xSemaphoreGive(roundMutex);
        if (!saved) Serial.println("BLE_PAIR_CHECKPOINT_FAILED");
        else if (message.event == gravity::PairEvent::Revoke) Serial.println("BLE_REVOKE_ACCEPTED");
        xSemaphoreTake(roundMutex, portMAX_DELAY);
    }
    if (message.event == gravity::PairEvent::Active && checkpoint.active() == message.generation &&
        device.getRSSI() >= -127 && device.getRSSI() <= 0) {
        hasObservation = true;
        pairedRoundSawBeacon = true;
        observedAt = millis();
        observedRssi = device.getRSSI();
    }
    xSemaphoreGive(roundMutex);
}

void scanContinuously(void* context) {
    auto& scan = *static_cast<BLEScan*>(context);
    for (;;) {
        scan.start(2, false);
        xSemaphoreTake(roundMutex, portMAX_DELAY);
        ++pairedRounds;
        if (pairedRoundSawBeacon) ++validPairedRounds;
        pairedRoundSawBeacon = false;
        xSemaphoreGive(roundMutex);
        scan.clearResults();
        vTaskDelay(pdMS_TO_TICKS(25) + 1);
    }
}

class Callbacks : public BLEAdvertisedDeviceCallbacks {
    void onResult(BLEAdvertisedDevice device) override {
        if (usePairing) {
            pairedResult(device);
            return;
        }
        gravity::Token token{};
        static GravityV1Codec codec;
        if(!codec.decode(device.getPayload(),device.getPayloadLength(),token)) return;
        xSemaphoreTake(roundMutex,portMAX_DELAY);
        if(collecting) roundData.add(token,device.getRSSI());
        xSemaphoreGive(roundMutex);
    }
} callbacks;
}

void GravityBleScanner::begin(PhysicalFeedback& feedback) {
    feedbackOutput = &feedback;
#if defined(GRAVITY_BLE_PAIR_KEY_HEX) || defined(GRAVITY_BLE_SESSION_TOKEN_HEX)
    usePairing = true;
    feedback.enablePairing();
#endif
#ifdef GRAVITY_BLE_SESSION_TOKEN_HEX
    if (!restorePair()) Serial.println("BLE_PAIR_CHECKPOINT_UNAVAILABLE");
#endif
    begin();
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
    if (usePairing) {
        TaskHandle_t* handle = nullptr;
#ifdef GRAVITY_PHASE3_LAB
        handle = &scanTask;
#endif
        if (xTaskCreate(scanContinuously, "gravity_scan", 4096, scan, 2, handle) != pdPASS)
            Serial.println("BLE_PAIR_SCAN_UNAVAILABLE");
        else Serial.println("BLE_PAIR_SCAN_STARTED");
    }
}
gravity::ScanRound GravityBleScanner::scan() {
    if (usePairing) return {};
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

bool GravityBleScanner::paired() const { return usePairing; }

GravityBleScanner::PairState GravityBleScanner::pairState() const {
    xSemaphoreTake(roundMutex, portMAX_DELAY);
    const PairState snapshot{checkpoint.active(), checkpoint.revoked(), pairedRounds, validPairedRounds};
    xSemaphoreGive(roundMutex);
    return snapshot;
}

bool GravityBleScanner::takePairedObservation(uint32_t generation, gravity::Observation& observation, uint32_t& capturedAt) {
    xSemaphoreTake(roundMutex, portMAX_DELAY);
    const bool ready = generation && checkpoint.active() == generation && hasObservation &&
                       uint32_t(millis() - observedAt) <= 2500;
    if (ready) {
        observation = {pairToken, observedRssi};
        capturedAt = observedAt;
        hasObservation = false;
    }
    xSemaphoreGive(roundMutex);
    return ready;
}

const gravity::Token& GravityBleScanner::pairedToken() const { return pairToken; }

#ifdef GRAVITY_PHASE3_LAB
void GravityBleScanner::armRevokeReset(bool afterCommit) { resetOnRevoke.store(afterCommit ? 2 : 1); }
void GravityBleScanner::suppressLabRevoke(bool suppress) { labRevokeFilter.store(suppress ? 1 : 0); }
unsigned GravityBleScanner::scanStackLow() const { return scanTask ? uxTaskGetStackHighWaterMark(scanTask) : 0; }
#endif
