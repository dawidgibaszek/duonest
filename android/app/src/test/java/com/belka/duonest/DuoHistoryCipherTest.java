package com.belka.duonest;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertFalse;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.junit.Test;

public class DuoHistoryCipherTest {
    private final byte[] key = new byte[32];
    private final byte[] trip = "{\"version\":1,\"points\":[[1800000000000,52.1,21.1,8,\"vehicle\",0.7]]}"
        .getBytes(StandardCharsets.UTF_8);

    @Test public void decryptsWithSharedV2FormatAndFreshNonce() throws Exception {
        var encrypted = DuoHistoryCipher.seal(trip, key, "owner-a", "trip-a", "key-a");
        var again = DuoHistoryCipher.seal(trip, key, "owner-a", "trip-a", "key-a");
        assertFalse(Arrays.equals(encrypted.nonce(), again.nonce()));
        assertArrayEquals(trip, decrypt(encrypted, "duonest.location.history.v2|owner-a|trip-a|key-a|owner"));
        assertArrayEquals(trip, DuoHistoryCipher.open(encrypted, key, "owner-a", "trip-a", "key-a"));
    }

    @Test(expected = AEADBadTagException.class)
    public void ciphertextCannotBeMovedBetweenTrips() throws Exception {
        var encrypted = DuoHistoryCipher.seal(trip, key, "owner-a", "trip-a", "key-a");
        DuoHistoryCipher.open(encrypted, key, "owner-a", "trip-b", "key-a");
    }

    private byte[] decrypt(DuoHistoryCipher.Envelope encrypted, String aad) throws Exception {
        Cipher recipient = Cipher.getInstance("AES/GCM/NoPadding");
        recipient.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, encrypted.nonce()));
        recipient.updateAAD(aad.getBytes(StandardCharsets.UTF_8));
        return recipient.doFinal(encrypted.ciphertext());
    }
}
