package com.muzikaparty.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

// SPEC-growth-sharing CAP-3/CAP-4: only our own challenge addresses reach the WebView.
public class LinkGateTest {
    private static final String H = "muzika.sofrimyamim.com";

    @Test public void challengeLinkKeepsOnlyPublicKeys() {
        assertEquals("https://muzika.sofrimyamim.com/?source=pwa&seed=4242&lang=he&v=1&b=12&m=he-IL&utm_source=share&utm_medium=qr",
                LinkGate.fromIncoming("https://muzika.sofrimyamim.com/?seed=4242&lang=he&v=1&b=12&m=he-IL&evil=1&utm_source=share&utm_medium=qr", H));
    }

    @Test public void otherHostsSchemesPathsAndPortsAreRefused() {
        assertNull(LinkGate.fromIncoming("http://muzika.sofrimyamim.com/?seed=1", H));
        assertNull(LinkGate.fromIncoming("https://evil.example/?seed=1", H));
        assertNull(LinkGate.fromIncoming("https://muzika.sofrimyamim.com.evil.example/?seed=1", H));
        assertNull(LinkGate.fromIncoming("https://muzika.sofrimyamim.com/privacy-policy.html", H));
        assertNull(LinkGate.fromIncoming("https://muzika.sofrimyamim.com:8443/?seed=1", H));
        assertNull(LinkGate.fromIncoming("javascript:alert(1)", H));
        assertNull(LinkGate.fromIncoming(null, H));
    }

    @Test public void badValuesAreDropped() {
        assertEquals("https://muzika.sofrimyamim.com/?source=pwa&lang=he",
                LinkGate.fromIncoming("https://muzika.sofrimyamim.com/?seed=%3Cscript%3E&lang=he&utm_medium=evil&utm_source=x&b=1234567890123", H));
    }

    @Test public void referrerWithChallengeOpensItOnceWithIr() {
        assertEquals("https://muzika.sofrimyamim.com/?source=pwa&seed=9&lang=it&v=1&utm_source=share&utm_medium=challenge&ir=1",
                LinkGate.fromReferrer("seed=9&lang=it&v=1&utm_source=share&utm_medium=challenge", H));
        assertEquals("https://muzika.sofrimyamim.com/?source=pwa&utm_source=share&utm_medium=invite&ir=1",
                LinkGate.fromReferrer("utm_source=share&utm_medium=invite", H));
    }

    @Test public void foreignReferrersAreIgnored() {
        assertNull(LinkGate.fromReferrer("utm_source=google-play&utm_medium=organic", H));
        assertNull(LinkGate.fromReferrer("", H));
        assertNull(LinkGate.fromReferrer(null, H));
    }

    // SPEC-viral-loop-phase1: the short link printed in the result card reaches the page, which expands it.
    @Test public void shortCardLinkPassesWithItsOwnFormat() {
        assertEquals("https://muzika.sofrimyamim.com/?source=pwa&c=21i3v9.he.1.nds.bc.mIL",
                LinkGate.fromIncoming("https://muzika.sofrimyamim.com/?c=21i3v9.he.1.nds.bc.mIL", H));
        assertEquals("https://muzika.sofrimyamim.com/?source=pwa",
                LinkGate.fromIncoming("https://muzika.sofrimyamim.com/?c=21i3v9.he.1.x%3Cscript%3E", H));
        assertEquals("https://muzika.sofrimyamim.com/?source=pwa",
                LinkGate.fromIncoming("https://muzika.sofrimyamim.com/?c=21i3v9.HE.1", H));
        assertEquals("https://muzika.sofrimyamim.com/?source=pwa&seed=9&utm_source=share&utm_medium=card&ir=1",
                LinkGate.fromReferrer("seed=9&utm_source=share&utm_medium=card", H));
    }

    // SPEC-viral-loop-phase2 v1.1: a challenge is valid for 30 days from the store click; the source stays.
    @Test public void oldReferrerDropsTheChallengeButKeepsTheSource() {
        long now = 1_800_000_000L, day = 24 * 60 * 60;
        String ref = "seed=9&lang=it&v=1&b=12&utm_source=share&utm_medium=card";
        assertEquals("https://muzika.sofrimyamim.com/?source=pwa&seed=9&lang=it&v=1&b=12&utm_source=share&utm_medium=card&ir=1",
                LinkGate.fromReferrer(ref, H, now - 29 * day, now));
        assertEquals("https://muzika.sofrimyamim.com/?source=pwa&utm_source=share&utm_medium=card&ir=1",
                LinkGate.fromReferrer(ref, H, now - 31 * day, now));
        assertNull(LinkGate.fromReferrer("seed=9&lang=it&v=1", H, now - 31 * day, now));
        // unknown click time (0): the challenge is kept
        assertEquals("https://muzika.sofrimyamim.com/?source=pwa&seed=9&lang=it&v=1&b=12&utm_source=share&utm_medium=card&ir=1",
                LinkGate.fromReferrer(ref, H, 0L, now));
    }

    @Test public void hasChallengeReadsTheBuiltAddress() {
        assertTrue(LinkGate.hasChallenge("https://muzika.sofrimyamim.com/?source=pwa&seed=9&ir=1"));
        assertTrue(LinkGate.hasChallenge("https://muzika.sofrimyamim.com/?source=pwa&c=21i3v9.he.1&ir=1"));
        assertFalse(LinkGate.hasChallenge("https://muzika.sofrimyamim.com/?source=pwa&utm_source=share&utm_medium=card&ir=1"));
        assertFalse(LinkGate.hasChallenge(null));
    }
}
