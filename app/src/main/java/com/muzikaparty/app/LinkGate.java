/*
 * LinkGate — SPEC-growth-sharing CAP-3/CAP-4. Decides which address the WebView may open from outside:
 * a challenge link that opened the app, or the Play Install Referrer of the first launch.
 * Only https on the app's own host, path "/", and the public challenge keys pass; everything else is dropped.
 * Plain Java (java.net.URI) so it is tested on a desktop JVM.
 */
package com.muzikaparty.app;

import java.net.URI;
import java.net.URLDecoder;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Pattern;

final class LinkGate {
    private LinkGate() {}

    // Same keys and limits as challenge.js / share.js (seed, lang, v, n, d, k, b, m, utm_*), plus "c": the short
    // challenge link printed in the result card (SPEC-viral-loop-phase1), which the page itself expands.
    static final String[] KEYS = {"seed", "lang", "v", "n", "d", "k", "b", "m", "c", "utm_source", "utm_medium"};
    private static final Pattern VALUE = Pattern.compile("[A-Za-z0-9-]{1,12}");
    // Same format as the head script of index.html: <seed36>.<lang>.<v>[.n..][.d..][.k][.b..][.m..]
    private static final Pattern SHORT = Pattern.compile(
            "[0-9a-z]{1,7}\\.[a-z]{2}\\.[1-9][0-9]{0,2}(\\.(n[0-9a-z]{1,4}|d[0-9]{3}|k|b[0-9a-z]{1,3}|m[A-Z]{2}))*");
    private static final Pattern MEDIUM = Pattern.compile("invite|score|challenge|qr|daily|card");

    /** A link that opened the app. Returns the address to load, or null to ignore it. */
    static String fromIncoming(String url, String host) {
        if (url == null || host == null) return null;
        URI u;
        try { u = new URI(url); } catch (Exception e) { return null; }
        if (!"https".equalsIgnoreCase(u.getScheme()) || !host.equalsIgnoreCase(u.getHost())) return null;
        if (u.getPort() != -1 && u.getPort() != 443) return null;
        String path = u.getRawPath();
        if (path != null && !path.isEmpty() && !"/".equals(path) && !"/index.html".equals(path)) return null;
        Map<String, String> q = parseQuery(u.getRawQuery());
        return build(host, q, false);
    }

    /**
     * The Play Install Referrer string of the first launch ("seed=1&lang=he&utm_medium=challenge").
     * Returns the address to open once (with ir=1), or null when it carries nothing of ours.
     */
    static String fromReferrer(String referrer, String host) {
        return fromReferrer(referrer, host, 0L, 0L);
    }

    /** SPEC-viral-loop-phase2 v1.1: a challenge is valid for 30 days from the store click. */
    static final long CHALLENGE_TTL_SECONDS = 30L * 24 * 60 * 60;
    private static final String[] CHALLENGE_KEYS = {"seed", "lang", "v", "n", "d", "k", "b", "m", "c"};

    /**
     * Same as above, with the click time of the referrer (referrerClickTimestampSeconds) and the current time.
     * A click older than 30 days drops the challenge keys and keeps the source (utm_*), so the install is still
     * attributed. A click time of 0 (unknown) keeps the challenge.
     */
    static String fromReferrer(String referrer, String host, long clickSeconds, long nowSeconds) {
        if (referrer == null || host == null || referrer.length() > 1000) return null;
        Map<String, String> q = parseQuery(referrer);
        if (clickSeconds > 0 && nowSeconds - clickSeconds > CHALLENGE_TTL_SECONDS) {
            for (String k : CHALLENGE_KEYS) q.remove(k);
        }
        boolean ours = q.containsKey("seed") || q.containsKey("c") || (q.containsKey("utm_medium") && "share".equals(q.get("utm_source")));
        if (!ours) return null;
        return build(host, q, true);
    }

    /** True when an address that fromReferrer built still opens a challenge. */
    static boolean hasChallenge(String url) {
        if (url == null) return false;
        int i = url.indexOf('?');
        if (i < 0) return false;
        Map<String, String> q = parseQuery(url.substring(i + 1));
        return q.containsKey("seed") || q.containsKey("c");
    }

    private static String build(String host, Map<String, String> q, boolean installed) {
        StringBuilder sb = new StringBuilder("https://").append(host.toLowerCase()).append("/?source=pwa");
        for (String k : KEYS) {
            String v = q.get(k);
            if (v == null) continue;
            if ("c".equals(k)) {
                if (v.length() > 40 || !SHORT.matcher(v).matches()) continue;
            } else if (!VALUE.matcher(v).matches()) continue;
            if ("utm_medium".equals(k) && !MEDIUM.matcher(v).matches()) continue;
            if ("utm_source".equals(k) && !"share".equals(v)) continue;
            sb.append('&').append(k).append('=').append(v);
        }
        if (installed) sb.append("&ir=1");
        return sb.toString();
    }

    static Map<String, String> parseQuery(String raw) {
        Map<String, String> out = new LinkedHashMap<>();
        if (raw == null || raw.isEmpty()) return out;
        for (String part : raw.split("&")) {
            int eq = part.indexOf('=');
            if (eq <= 0) continue;
            try {
                String k = URLDecoder.decode(part.substring(0, eq), "UTF-8");
                String v = URLDecoder.decode(part.substring(eq + 1), "UTF-8");
                if (!out.containsKey(k)) out.put(k, v); // first value wins, like URLSearchParams.get
            } catch (Exception e) { /* malformed pair: dropped */ }
        }
        return out;
    }
}
