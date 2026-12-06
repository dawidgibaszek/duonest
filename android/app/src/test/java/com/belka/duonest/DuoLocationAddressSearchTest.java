package com.belka.duonest;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class DuoLocationAddressSearchTest {
    @Test public void acceptsTrimmedQueriesWithinTheUtf16LengthLimit() {
        assertEquals("Łódź", DuoLocationPlugin.normalizedAddressQuery(" Łódź "));
        assertEquals("abc", DuoLocationPlugin.normalizedAddressQuery("  abc\n"));
        String longest = "\uD83C\uDFE0".repeat(90);
        assertEquals(longest, DuoLocationPlugin.normalizedAddressQuery(longest));
        assertNull(DuoLocationPlugin.normalizedAddressQuery(longest + "x"));
        assertNull(DuoLocationPlugin.normalizedAddressQuery(" ab "));
        assertNull(DuoLocationPlugin.normalizedAddressQuery(null));
    }
}
