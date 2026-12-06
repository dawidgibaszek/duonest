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
        assertTrue(DuoLocationWorker.shouldRetry(0, 30_000, 0, true));
        assertTrue(DuoLocationWorker.shouldRetry(0, 30_000, 408, true));
        assertTrue(DuoLocationWorker.shouldRetry(0, 30_000, 429, true));
        assertTrue(DuoLocationWorker.shouldRetry(0, 30_000, 503, true));
        assertFalse(DuoLocationWorker.shouldRetry(1, 30_000, 0, true));
        assertFalse(DuoLocationWorker.shouldRetry(0, 15_000, 0, true));
        assertFalse(DuoLocationWorker.shouldRetry(0, -1, 0, true));
    }

    @Test public void widgetUploadFailureDoesNotScheduleAnotherFix() {
        assertFalse(DuoLocationWorker.shouldRetry(0, 30_000, 0, false));
        assertFalse(DuoLocationWorker.shouldRetry(0, 30_000, 503, false));
    }

    @Test public void doesNotRetryConfirmedOrRejectedUploads() {
        assertFalse(DuoLocationWorker.shouldRetry(0, 30_000, 200, true));
        assertFalse(DuoLocationWorker.shouldRetry(0, 30_000, 302, true));
        assertFalse(DuoLocationWorker.shouldRetry(0, 30_000, 400, true));
        assertFalse(DuoLocationWorker.shouldRetry(0, 30_000, 401, true));
        assertFalse(DuoLocationWorker.shouldRetry(0, 30_000, 403, true));
    }
}
