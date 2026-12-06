package com.belka.duonest;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.location.Location;
import android.os.SystemClock;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.util.UUID;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class DuoLocationSharingTest {
    @Test public void acceptsTheSameNodeEnvelopeAndKeyFingerprint() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        var recipient = new DuoLocationSharing.Scope("recipient", "android-test-pair", "sender", "recipient");
        var envelope = new DuoLocationSharing.Envelope("Yw3NKWbEM2aRElRIu7JbTw", "ICEiIyQlJicoKSor",
            "oUPIBAT9bmd5USSnuaWWuPAzO83X-Ea04Va2Nr8");
        try {
            DuoLocationSharing.importKey(context, recipient, envelope.keyId(), "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8");
            assertEquals("synthetic-fix", DuoLocationSharing.open(context, recipient, "fix",
                "9625905e-f2aa-48f1-ab15-9d8b09d13e75", envelope.json()));
        } finally {
            DuoLocationSharing.remove(context, "recipient", "android-test-pair");
        }
    }

    @Test public void foregroundFixRequiresFreshTimeAndPreservesApproximateAccuracy() {
        long start = SystemClock.elapsedRealtimeNanos() - 1_000;
        long now = System.currentTimeMillis();
        var fix = new Location("synthetic");
        fix.setElapsedRealtimeNanos(start);
        fix.setTime(now);
        fix.setAccuracy(10_000);
        assertTrue(DuoLocationPlugin.usableSharingFix(fix, start, now));
        fix.setAccuracy(10_001);
        assertFalse(DuoLocationPlugin.usableSharingFix(fix, start, now));
        fix.setAccuracy(5000);
        fix.setTime(now - 20_001);
        assertFalse(DuoLocationPlugin.usableSharingFix(fix, start, now));
        fix.setTime(now);
        fix.setElapsedRealtimeNanos(start - 1);
        assertFalse(DuoLocationPlugin.usableSharingFix(fix, start, now));
    }

    @Test public void opensOnlyForTheRightPairDirectionKindAndId() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String pid = UUID.randomUUID().toString();
        String otherPair = UUID.randomUUID().toString();
        String id = UUID.randomUUID().toString();
        var sender = new DuoLocationSharing.Scope("sender", pid, "sender", "recipient");
        var recipient = new DuoLocationSharing.Scope("recipient", pid, "sender", "recipient");
        var anotherPairSender = new DuoLocationSharing.Scope("sender", otherPair, "sender", "recipient");
        var anotherPairRecipient = new DuoLocationSharing.Scope("recipient", otherPair, "sender", "recipient");
        var reversed = new DuoLocationSharing.Scope("sender", pid, "recipient", "sender");
        try {
            var transfer = DuoLocationSharing.create(context, sender);
            assertThrows(IllegalArgumentException.class, () -> DuoLocationSharing.create(context, recipient));
            assertThrows(IllegalArgumentException.class, () ->
                DuoLocationSharing.importKey(context, sender, transfer.keyId(), transfer.transferCode()));
            assertThrows(IllegalArgumentException.class, () ->
                DuoLocationSharing.importKey(context, recipient, transfer.keyId(), transfer.transferCode() + "="));
            assertThrows(GeneralSecurityException.class, () ->
                DuoLocationSharing.importKey(context, recipient, "AAAAAAAAAAAAAAAAAAAAAA", transfer.transferCode()));
            DuoLocationSharing.importKey(context, recipient, transfer.keyId(), transfer.transferCode());
            DuoLocationSharing.importKey(context, reversed, transfer.keyId(), transfer.transferCode());
            DuoLocationSharing.importKey(context, anotherPairRecipient, transfer.keyId(), transfer.transferCode());

            String payload = "{\"latitude\":52,\"longitude\":21}";
            var envelope = DuoLocationSharing.seal(context, sender, "fix", id, transfer.keyId(), payload);
            assertEquals(payload, DuoLocationSharing.open(context, recipient, "fix", id, envelope.json()));
            assertNotEquals(envelope.nonce(),
                DuoLocationSharing.seal(context, sender, "fix", id, transfer.keyId(), payload).nonce());
            assertThrows(GeneralSecurityException.class, () ->
                DuoLocationSharing.open(context, recipient, "trip", id, envelope.json()));
            assertThrows(GeneralSecurityException.class, () ->
                DuoLocationSharing.open(context, recipient, "fix", UUID.randomUUID().toString(), envelope.json()));
            assertThrows(GeneralSecurityException.class, () ->
                DuoLocationSharing.open(context, anotherPairRecipient, "fix", id, envelope.json()));
            assertThrows(GeneralSecurityException.class, () ->
                DuoLocationSharing.open(context, reversed, "fix", id, envelope.json()));
            assertThrows(IllegalArgumentException.class, () ->
                DuoLocationSharing.open(context, sender, "fix", id, envelope.json()));

            var anotherTransfer = DuoLocationSharing.create(context, anotherPairSender);
            DuoLocationSharing.importKey(context, anotherPairRecipient, anotherTransfer.keyId(), anotherTransfer.transferCode());
            var anotherEnvelope = DuoLocationSharing.seal(context, anotherPairSender, "trip", id, anotherTransfer.keyId(), payload);
            DuoLocationSharing.remove(context, "recipient", pid);
            assertThrows(IOException.class, () -> DuoLocationSharing.open(context, recipient, "fix", id, envelope.json()));
            assertEquals(payload, DuoLocationSharing.open(context, anotherPairRecipient, "trip", id, anotherEnvelope.json()));
            assertEquals(transfer.keyId(), DuoLocationSharing.seal(context, sender, "fix", id, transfer.keyId(), payload).keyId());

            var reverseSender = new DuoLocationSharing.Scope("recipient", pid, "recipient", "sender");
            var reverseTransfer = DuoLocationSharing.create(context, reverseSender);
            DuoLocationSharing.importKey(context, reversed, reverseTransfer.keyId(), reverseTransfer.transferCode());
            var reverseEnvelope = DuoLocationSharing.seal(context, reverseSender, "fix", id, reverseTransfer.keyId(), payload);
            DuoLocationSharing.removeKey(context, sender, transfer.keyId());
            assertThrows(IOException.class, () -> DuoLocationSharing.seal(context, sender, "fix", id, transfer.keyId(), payload));
            assertEquals(payload, DuoLocationSharing.open(context, reversed, "fix", id, reverseEnvelope.json()));
        } finally {
            for (String uid : new String[]{"sender", "recipient"}) {
                DuoLocationSharing.remove(context, uid, pid);
                DuoLocationSharing.remove(context, uid, otherPair);
            }
        }
    }
}
