package com.belka.duonest;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class DuoLocationWorkerTest {
    @Test public void resumeCannotExtendThePersistedConsentDeadline() {
        assertEquals(1_000L, DuoLocationWorker.acceptedSessionDeadline(true, 1_000, 2_000));
        assertEquals(500L, DuoLocationWorker.acceptedSessionDeadline(true, 1_000, 500));
        assertEquals(2_000L, DuoLocationWorker.acceptedSessionDeadline(false, 1_000, 2_000));
    }

    @Test public void retriesTransientFailuresAtMostOnceWithTimeForAnotherFix() {
        assertTrue(DuoLocationWorker.shouldRetry(0, 30_000, 0));
        assertTrue(DuoLocationWorker.shouldRetry(0, 30_000, 408));
        assertTrue(DuoLocationWorker.shouldRetry(0, 30_000, 429));
        assertTrue(DuoLocationWorker.shouldRetry(0, 30_000, 503));
        assertFalse(DuoLocationWorker.shouldRetry(1, 30_000, 0));
        assertFalse(DuoLocationWorker.shouldRetry(0, 15_000, 0));
        assertFalse(DuoLocationWorker.shouldRetry(0, -1, 0));
    }

    @Test public void doesNotRetryConfirmedOrRejectedUploads() {
        assertFalse(DuoLocationWorker.shouldRetry(0, 30_000, 200));
        assertFalse(DuoLocationWorker.shouldRetry(0, 30_000, 302));
        assertFalse(DuoLocationWorker.shouldRetry(0, 30_000, 400));
        assertFalse(DuoLocationWorker.shouldRetry(0, 30_000, 401));
        assertFalse(DuoLocationWorker.shouldRetry(0, 30_000, 403));
    }
}
