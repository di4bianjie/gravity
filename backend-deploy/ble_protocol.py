"""Proposed application payload, NOT a flashed firmware or authenticated BLE transport.

21 bytes: version:u8, notification_id:8 bytes, target_handle:8 bytes, expiry:u32 BE.
Target handle = first 8 bytes of SHA256(own current beacon token as lowercase UTF-8).
Transport framing/manufacturer/service identifier must be agreed with hardware team.
"""
import hashlib
import struct


def own_handle(token):
    if len(token) != 32:
        raise ValueError('invalid beacon token')
    bytes.fromhex(token)
    return hashlib.sha256(token.lower().encode()).hexdigest()[:16]


def encode(command):
    nid = bytes.fromhex(command['notification_id'])
    target = bytes.fromhex(command['target_handle'])
    if len(nid) != 8 or len(target) != 8 or command['protocol_version'] != 1:
        raise ValueError('invalid notification')
    return struct.pack('!B8s8sI', 1, nid, target, command['expires_at'])


def decode(payload, *, own_token, now, seen_ids):
    if len(payload) != 21:
        raise ValueError('invalid payload length')
    version, nid, handle, expiry = struct.unpack('!B8s8sI', payload)
    for key in list(seen_ids):
        if seen_ids[key] <= now:
            del seen_ids[key]
    if version != 1 or handle.hex() != own_handle(own_token) or expiry <= now or expiry > now+60:
        return None
    if nid.hex() in seen_ids:
        return None
    if len(seen_ids) >= 256:
        return None
    seen_ids[nid.hex()] = expiry
    return dict(notification_id=nid.hex(), expires_at=expiry, state='received')
