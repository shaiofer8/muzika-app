/*
 * MainActivity — native WebView shell that replaces the previous Trusted Web
 * Activity (TWA). Loads the site directly inside the app's own WebView
 * instead of delegating rendering to Chrome via Custom Tabs, so Play
 * Console counts in-app engagement correctly.
 */
package com.muzikaparty.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Message;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.graphics.Color;
import android.view.Gravity;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import com.google.android.gms.ads.AdRequest;
import com.google.android.gms.ads.AdSize;
import com.google.android.gms.ads.AdView;
import com.google.android.gms.ads.AdError;
import com.google.android.gms.ads.FullScreenContentCallback;
import com.google.android.gms.ads.LoadAdError;
import com.google.android.gms.ads.interstitial.InterstitialAd;
import com.google.android.gms.ads.interstitial.InterstitialAdLoadCallback;
import com.google.android.gms.ads.rewarded.RewardedAd;
import com.google.android.gms.ads.rewarded.RewardedAdLoadCallback;
import com.google.android.ump.ConsentInformation;
import com.google.android.ump.ConsentRequestParameters;
import com.google.android.ump.UserMessagingPlatform;
import android.webkit.JavascriptInterface;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import androidx.core.content.FileProvider;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.android.installreferrer.api.InstallReferrerClient;
import com.android.installreferrer.api.InstallReferrerStateListener;
import com.android.installreferrer.api.ReferrerDetails;
import java.io.File;
import java.io.FileOutputStream;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.json.JSONObject;

public class MainActivity extends Activity {

    private WebView webView;
    private AdView mAdView;
    private FrameLayout adHolder;
    private ConsentInformation consentInfo;
    private String ownHost;
    private boolean firstLoadDone = false;
    private static final String PREFS = "muzika";
    private static final String REFERRER_DONE = "install_referrer_done";
    private static final int MAX_IMAGE_BASE64 = 8 * 1024 * 1024;
    private static final int MAX_TEXT = 2000;
    // SPEC-viral-loop-phase2 v1.1: how long the first launch waits for the install referrer (was 1500 ms).
    private static final int REFERRER_WAIT_MS = 2000;
    // Rewarded and interstitial ads (CAP-3/CAP-4). The page decides when (ads.js: caps, kill switches); the app only
    // loads and shows, and only when the user's consent allows ads (same check as the banner).
    private static final Pattern AD_UNIT = Pattern.compile("ca-app-pub-\\d{16}/\\d{10}");
    private static final Set<String> PLACEMENTS = new HashSet<>(Arrays.asList("hint", "skip", "streak_shield"));
    private JavaScriptReplyProxy adsReply;
    private String pendingLate;
    private InterstitialAd interstitial;
    private boolean interstitialLoading = false;
    private final Map<String, RewardedAd> rewarded = new HashMap<>();
    private final Set<String> rewardedLoading = new HashSet<>();

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Vertical stack: WebView takes the remaining height, AdView sits below it.
        // Overlaying the ad on the WebView hid the bottom buttons from touch input.
        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        webView = new WebView(this);
        container.addView(webView, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        // The banner stays hidden until the score popup asks for it (see AdBridge).
        mAdView = new AdView(this);
        mAdView.setAdUnitId("ca-app-pub-4066391446449273/6201064269");
        mAdView.setAdSize(AdSize.BANNER);

        // targetSdk 35+ draws edge-to-edge, so the bottom of the window sits under
        // the navigation bar. The ad lives in a holder padded by that inset, so the
        // banner is fully visible with both gesture and 3-button navigation.
        adHolder = new FrameLayout(this);
        adHolder.setBackgroundColor(Color.BLACK);
        adHolder.setVisibility(View.GONE);
        adHolder.addView(mAdView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER_HORIZONTAL));
        adHolder.setOnApplyWindowInsetsListener((v, insets) -> {
            v.setPadding(0, 0, 0, insets.getSystemWindowInsetBottom());
            return insets;
        });
        container.addView(adHolder, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        setContentView(container);

        requestConsent();

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setSupportMultipleWindows(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMediaPlaybackRequiresUserGesture(false);

        webView.addJavascriptInterface(new AdBridge(), "MuzikaAds");

        ownHost = getString(R.string.hostName);
        installShareBridge();
        installAdsBridge();

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (request.isForMainFrame() && !ownHost.equalsIgnoreCase(uri.getHost())) {
                    openExternally(uri);
                    return true;
                }
                return false;
            }
        });

        // Links that open with target="_blank" (WhatsApp contact button, the
        // YouTube fallback link, and share.js's wa.me fallback) come through
        // here instead of shouldOverrideUrlLoading, since they're new-window
        // requests rather than in-place navigation.
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog,
                                           boolean isUserGesture, Message resultMsg) {
                WebView.HitTestResult hit = view.getHitTestResult();
                String targetUrl = hit != null ? hit.getExtra() : null;

                if (targetUrl != null) {
                    openExternally(Uri.parse(targetUrl));
                    return false;
                }

                // window.open() called from script (no direct anchor tap to
                // read from HitTestResult) — capture the URL via a throwaway
                // WebView acting as the new window's transport target.
                WebView offscreen = new WebView(MainActivity.this);
                offscreen.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                        openExternally(request.getUrl());
                        return true;
                    }
                });
                WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                transport.setWebView(offscreen);
                resultMsg.sendToTarget();
                return true;
            }
        });

        startFirstLoad(getIntent());
    }

    // ---- SPEC-growth-sharing CAP-3/CAP-4: which address opens first ----
    // 1. a challenge link that opened the app; 2. on the very first launch only, the Play Install Referrer
    // (a challenge that survived the install), waited for at most 2 s; 3. the normal start address.
    // SPEC-viral-loop-phase2 v1.1: a referrer that comes after the wait is no longer dropped: it goes to the page,
    // which offers the challenge once without stopping a game. A store click older than 30 days loses its challenge.
    private void startFirstLoad(Intent intent) {
        String fromLink = incomingLink(intent);
        if (fromLink != null) { loadOnce(fromLink); return; }
        final SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        if (prefs.getBoolean(REFERRER_DONE, false)) { loadOnce(getString(R.string.launchUrl)); return; }
        final Handler main = new Handler(Looper.getMainLooper());
        main.postDelayed(() -> loadOnce(getString(R.string.launchUrl)), REFERRER_WAIT_MS);
        final InstallReferrerClient client;
        try {
            client = InstallReferrerClient.newBuilder(this).build();
        } catch (RuntimeException e) {
            prefs.edit().putBoolean(REFERRER_DONE, true).apply();
            loadOnce(getString(R.string.launchUrl));
            return;
        }
        client.startConnection(new InstallReferrerStateListener() {
            @Override
            public void onInstallReferrerSetupFinished(int code) {
                String target = null;
                if (code == InstallReferrerClient.InstallReferrerResponse.OK) {
                    try {
                        ReferrerDetails details = client.getInstallReferrer();
                        target = LinkGate.fromReferrer(details.getInstallReferrer(), ownHost,
                                details.getReferrerClickTimestampSeconds(), System.currentTimeMillis() / 1000L);
                    } catch (Exception e) { target = null; }
                }
                // Read once per install: a later launch never reopens the same challenge.
                if (code != InstallReferrerClient.InstallReferrerResponse.SERVICE_UNAVAILABLE) {
                    prefs.edit().putBoolean(REFERRER_DONE, true).apply();
                }
                try { client.endConnection(); } catch (Exception e) { /* ignore */ }
                final String found = target;
                main.post(() -> {
                    if (!firstLoadDone) loadOnce(found != null ? found : getString(R.string.launchUrl));
                    else if (found != null) deliverLate(found);
                });
            }

            @Override
            public void onInstallReferrerServiceDisconnected() { /* the timeout above loads the start address */ }
        });
    }

    private void loadOnce(String url) {
        if (firstLoadDone || webView == null) return;
        firstLoadDone = true;
        webView.loadUrl(url);
    }

    private String incomingLink(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction()) || intent.getData() == null) return null;
        return LinkGate.fromIncoming(intent.getData().toString(), ownHost);
    }

    // A challenge link while the app is already open (singleTask): load it in the running WebView.
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String url = incomingLink(intent);
        if (url != null && webView != null) {
            firstLoadDone = true;
            webView.loadUrl(url);
        }
    }

    // ---- SPEC-growth-sharing CAP-1: native share sheet with the result card ----
    // Registered only for https://<own host>, so neither the YouTube frame nor any other page can reach it.
    // The page posts JSON {type:"share", text, image(base64 PNG, optional)}; nothing is sent by the app itself.
    private void installShareBridge() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return; // web falls back to copy
        WebViewCompat.addWebMessageListener(webView, "MuzikaShareNative",
                Collections.singleton("https://" + ownHost),
                (WebView view, WebMessageCompat message, Uri sourceOrigin, boolean isMainFrame, JavaScriptReplyProxy reply) -> {
                    if (!isMainFrame || sourceOrigin == null || !ownHost.equalsIgnoreCase(sourceOrigin.getHost())) return;
                    String data = message.getData();
                    if (data == null || data.length() > MAX_IMAGE_BASE64 + MAX_TEXT + 200) return;
                    try {
                        JSONObject o = new JSONObject(data);
                        if (!"share".equals(o.optString("type"))) return;
                        String text = o.optString("text", "");
                        if (text.length() > MAX_TEXT) text = text.substring(0, MAX_TEXT);
                        shareCard(text, o.optString("image", ""));
                    } catch (Exception e) { /* malformed message: ignored */ }
                });
    }

    private void shareCard(String text, String imageBase64) {
        Intent send = new Intent(Intent.ACTION_SEND);
        send.putExtra(Intent.EXTRA_TEXT, text);
        Uri image = null;
        if (imageBase64 != null && !imageBase64.isEmpty() && imageBase64.length() <= MAX_IMAGE_BASE64) {
            try {
                byte[] png = Base64.decode(imageBase64, Base64.DEFAULT);
                boolean isPng = png.length > 8 && (png[0] & 0xFF) == 0x89 && png[1] == 'P' && png[2] == 'N' && png[3] == 'G';
                if (isPng) {
                    File dir = new File(getCacheDir(), "shared");
                    if (!dir.exists()) dir.mkdirs();
                    File file = new File(dir, "muzika-score.png");
                    try (FileOutputStream out = new FileOutputStream(file)) { out.write(png); }
                    image = FileProvider.getUriForFile(this, getPackageName() + ".share", file);
                }
            } catch (Exception e) { image = null; }
        }
        if (image != null) {
            send.setType("image/png");
            send.putExtra(Intent.EXTRA_STREAM, image);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } else {
            send.setType("text/plain");
        }
        try {
            startActivity(Intent.createChooser(send, null));
        } catch (android.content.ActivityNotFoundException e) { /* no app can share: nothing sensible to do */ }
    }

    private void openExternally(Uri uri) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (android.content.ActivityNotFoundException e) {
            // No app can handle this URI (rare) — nothing sensible to do.
        }
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && webView.canGoBack()) {
            webView.goBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onDestroy() {
        webView.destroy();
        super.onDestroy();
    }

    // EEA/UK consent (Google UMP). Ads are requested only when canRequestAds() is true.
    private void requestConsent() {
        ConsentRequestParameters params = new ConsentRequestParameters.Builder()
                .setTagForUnderAgeOfConsent(false)
                .build();
        consentInfo = UserMessagingPlatform.getConsentInformation(this);
        consentInfo.requestConsentInfoUpdate(this, params,
                () -> UserMessagingPlatform.loadAndShowConsentFormIfRequired(this, formError -> { }),
                requestError -> { });
    }

    // ---- SPEC-viral-loop-phase2 v1.1: channel with ads.js (MuzikaAdsNative) ----
    // Like the share bridge: registered only for https://<own host> and answered only from the main frame, so the
    // YouTube frame cannot ask for an ad. Messages are small JSON objects; every answer goes back on the same channel.
    private void installAdsBridge() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return; // no channel: no new ad formats
        WebViewCompat.addWebMessageListener(webView, "MuzikaAdsNative",
                Collections.singleton("https://" + ownHost),
                (WebView view, WebMessageCompat message, Uri sourceOrigin, boolean isMainFrame, JavaScriptReplyProxy reply) -> {
                    if (!isMainFrame || sourceOrigin == null || !ownHost.equalsIgnoreCase(sourceOrigin.getHost())) return;
                    String data = message.getData();
                    if (data == null || data.length() > 500) return;
                    try {
                        JSONObject o = new JSONObject(data);
                        adsReply = reply; // the newest page that spoke to us
                        switch (o.optString("type")) {
                            case "hello": flushLate(); break;
                            case "interstitial_load": loadInterstitial(o.optString("unit", "")); break;
                            case "interstitial_show": showInterstitial(); break;
                            case "rewarded_load": loadRewarded(o.optString("placement", ""), o.optString("unit", "")); break;
                            case "rewarded_show": showRewarded(o.optString("placement", "")); break;
                            default: break;
                        }
                    } catch (Exception e) { /* malformed message: ignored */ }
                });
    }

    private void sendToPage(String type, String key, Object value, String key2, Object value2) {
        if (adsReply == null) return;
        try {
            JSONObject o = new JSONObject();
            o.put("type", type);
            if (key != null) o.put(key, value);
            if (key2 != null) o.put(key2, value2);
            adsReply.postMessage(o.toString());
        } catch (Exception e) { /* the page is gone: nothing to tell */ }
    }

    private void deliverLate(String url) {
        pendingLate = url;
        flushLate();
    }

    private void flushLate() {
        if (pendingLate == null || adsReply == null) return;
        String url = pendingLate;
        pendingLate = null;
        sendToPage("late_referrer", "url", url, null, null);
    }

    private boolean adsAllowed() {
        return consentInfo != null && consentInfo.canRequestAds();
    }

    private void loadInterstitial(String unit) {
        if (!adsAllowed() || !AD_UNIT.matcher(unit).matches()) { sendToPage("interstitial_failed", null, null, null, null); return; }
        if (interstitial != null) { sendToPage("interstitial_loaded", null, null, null, null); return; }
        if (interstitialLoading) return;
        interstitialLoading = true;
        InterstitialAd.load(this, unit, new AdRequest.Builder().build(), new InterstitialAdLoadCallback() {
            @Override
            public void onAdLoaded(InterstitialAd ad) {
                interstitialLoading = false;
                interstitial = ad;
                sendToPage("interstitial_loaded", null, null, null, null);
            }

            @Override
            public void onAdFailedToLoad(LoadAdError error) {
                interstitialLoading = false;
                interstitial = null;
                sendToPage("interstitial_failed", null, null, null, null); // no fill: the page continues silently
            }
        });
    }

    private void showInterstitial() {
        InterstitialAd ad = interstitial;
        interstitial = null;
        if (ad == null || !adsAllowed()) { sendToPage("interstitial_failed", null, null, null, null); return; }
        ad.setFullScreenContentCallback(new FullScreenContentCallback() {
            @Override
            public void onAdShowedFullScreenContent() { sendToPage("interstitial_showing", null, null, null, null); }

            @Override
            public void onAdDismissedFullScreenContent() { sendToPage("interstitial_closed", null, null, null, null); }

            @Override
            public void onAdFailedToShowFullScreenContent(AdError error) { sendToPage("interstitial_failed", null, null, null, null); }
        });
        ad.show(this);
    }

    private void loadRewarded(String placement, String unit) {
        if (!PLACEMENTS.contains(placement)) return;
        if (!adsAllowed() || !AD_UNIT.matcher(unit).matches()) { sendToPage("rewarded_failed", "placement", placement, null, null); return; }
        if (rewarded.containsKey(placement)) { sendToPage("rewarded_loaded", "placement", placement, null, null); return; }
        if (rewardedLoading.contains(placement)) return;
        rewardedLoading.add(placement);
        RewardedAd.load(this, unit, new AdRequest.Builder().build(), new RewardedAdLoadCallback() {
            @Override
            public void onAdLoaded(RewardedAd ad) {
                rewardedLoading.remove(placement);
                rewarded.put(placement, ad);
                sendToPage("rewarded_loaded", "placement", placement, null, null);
            }

            @Override
            public void onAdFailedToLoad(LoadAdError error) {
                rewardedLoading.remove(placement);
                rewarded.remove(placement);
                sendToPage("rewarded_failed", "placement", placement, null, null); // no fill: the page hides the button
            }
        });
    }

    // The reward is earned only when AdMob says so (the ad played to its reward point). Closing early: earned=false.
    private void showRewarded(String placement) {
        RewardedAd ad = PLACEMENTS.contains(placement) ? rewarded.remove(placement) : null;
        if (ad == null || !adsAllowed()) { sendToPage("rewarded_failed", "placement", placement, null, null); return; }
        final boolean[] earned = {false};
        ad.setFullScreenContentCallback(new FullScreenContentCallback() {
            @Override
            public void onAdDismissedFullScreenContent() { sendToPage("rewarded_closed", "placement", placement, "earned", earned[0]); }

            @Override
            public void onAdFailedToShowFullScreenContent(AdError error) { sendToPage("rewarded_failed", "placement", placement, null, null); }
        });
        ad.show(this, rewardItem -> earned[0] = true);
    }

    // Called from score.js: the banner is shown only while the score popup is open.
    private class AdBridge {
        @JavascriptInterface
        public void show() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (consentInfo == null || !consentInfo.canRequestAds()) return;
                    if (adHolder.getVisibility() == View.VISIBLE) return;
                    adHolder.setVisibility(View.VISIBLE);
                    adHolder.requestApplyInsets();
                    mAdView.loadAd(new AdRequest.Builder().build());
                }
            });
        }

        @JavascriptInterface
        public void hide() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    adHolder.setVisibility(View.GONE);
                }
            });
        }
    }
}
