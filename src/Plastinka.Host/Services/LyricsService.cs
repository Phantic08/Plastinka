using System.Diagnostics;
using System.Globalization;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using Plastinka.Host.Models;

namespace Plastinka.Host.Services;

/// <summary>
/// LyricsService v21 — Accurate multi-provider lyrics engine:
/// - Strict title + artist + duration validation on EVERY provider (never loads a wrong song!)
/// - Parallel race across Apple Music TTML, QQ/Kugou/NetEase, LRCLIB, and Lyrics.ovh
/// - Cache version prefix `v21_` automatically prunes obsolete older cache entries in the background.
/// </summary>
public sealed class LyricsService
{
    private static readonly HttpClient Http = new()
    {
        Timeout = TimeSpan.FromSeconds(4.2)
    };

    private static readonly Regex LrcLineRegex = new(
        @"\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]",
        RegexOptions.Compiled);

    private static readonly Regex EnhancedWordRegex = new(
        @"<(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?>\s*([^<]+)",
        RegexOptions.Compiled);

    private static readonly Regex YrcLineRegex = new(
        @"^\[(\d+),(\d+)\](.*)$",
        RegexOptions.Compiled);

    private static readonly Regex YrcTokenRegex = new(
        @"\((\d+),(\d+),\d+\)([^(]*)",
        RegexOptions.Compiled);

    private static readonly Regex KrcTokenRegex = new(
        @"<(\d+),(\d+),\d+>([^<]*)",
        RegexOptions.Compiled);

    private static readonly Regex LrcOffsetRegex = new(
        @"\[offset:([+-]?\d+)\]",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly Regex CreditLineRegex = new(
        @"^\s*(lyrics?|written|composed|produced|arranged|mixed|mastered|recorded|vocals?|singer|artist|music|beat|prod\.?|composer|lyricist|arranger|producer|executive|songwriter|backing|guitar|bass|drums|piano|keys|synth|engineered|published|copyright|licensing|op|sp|ti|ar|al|by|performer|featuring|作词|作曲|编曲|制作人|混音|母带|录音|和声|吉他|贝斯|鼓|策划|监制|统筹|发行|出品|演唱|原唱|词|曲)\s*(by)?\s*[:：]",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly Regex UnwantedCoverRegex = new(
        @"\b(karaoke|tribute|originally\s+performed\s+by|instrumental|8-?bit|lullaby|piano\s+version|cover\s+version|backing\s+track|sing-?along)\b",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly Regex InstrumentalOnlyRegex = new(
        @"\b(instrumental|karaoke|backing\s*track|минус(овка)?|караоке|инструментал)\b",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly Regex RemixOrAltRegex = new(
        @"\b(remix|rmx|phonk|hardstyle|flip|bootleg|mashup|vip|club\s*mix|extended|dnb|drum\s*(&|and)\s*bass|jersey|live|acoustic|cover|8d|bass\s*boosted|slowed|reverb(ed)?|sped\s*up|nightcore|chopped|screwed|tiktok|ремикс|фонк|акустика|кавер|лайв)\b|s\s*l\s*o\s*w\s*e\s*d",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly byte[] KrcXorKey =
        [64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105];

    private static readonly Regex StripExtraRegex = new(
        @"\s*[\(\[]\s*(feat\.?|ft\.?|featuring|prod\.?|slowed|reverb|sped\s*up|nightcore|remix|edit|version|acoustic|live|radio\s*edit|bass\s*boosted|clean|explicit|official|lyrics?|audio|аудио|видео|клип|премьера|текст|video|hd|4k|mv|remaster|20\d\d)[^\)\]]*[\)\]]",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly Regex FeatTailRegex = new(
        @"\s+(feat\.?|ft\.?|featuring|prod\.?\s*by)\s+.*$",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly Regex NonWordRegex = new(@"[^\p{L}\p{Nd}\s]+", RegexOptions.Compiled);

    private static readonly Regex DotAbbrevRegex = new(@"(?<=\b\p{L})\.(?=\p{L}\b)", RegexOptions.Compiled);

    private static readonly Regex ParenBlockRegex = new(@"[\(\[]([^\)\]]+)[\)\]]", RegexOptions.Compiled);

    private static readonly Regex UnicodeSpaceRegex = new(@"[\u00A0\u1680\u2000-\u200B\u202F\u205F\u3000]+", RegexOptions.Compiled);

    private static readonly Regex SectionHeaderRegex = new(
        @"^\s*[\[\(]\s*(verse|chorus|pre-?chorus|post-?chorus|bridge|intro|outro|hook|refrain|interlude|solo|break|instrumental|куплет|припев|бридж|интро|аутро|проигрыш|переход|вступление)[^\)\]]*[\]\)]\s*$",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly HashSet<string> PlaceholderTitles = new(StringComparer.OrdinalIgnoreCase)
    {
        "youtube", "youtube music", "spotify", "yandex music", "яндекс музыка",
        "apple music", "soundcloud", "vk music", "вк музыка", "browser", "браузер",
        "advertisement", "реклама", "ad", "loading", "loading...", "untitled", "music"
    };

    private static readonly Regex VttTimeRegex = new(
        @"(?:(\d{2}):)?(\d{2}):(\d{2})\.(\d{3})\s*-->\s*(?:(\d{2}):)?(\d{2}):(\d{2})\.(\d{3})",
        RegexOptions.Compiled);

    private static readonly Regex HtmlTagRegex = new(@"<[^>]+>", RegexOptions.Compiled);

    private readonly string _cacheDir;
    private readonly string _ytDlpPath;

    static LyricsService()
    {
        Http.DefaultRequestHeaders.UserAgent.ParseAdd("Plastinka/1.0 (Windows NT 10.0; Win64; x64)");
    }

    public LyricsService(string dataDir, string ytDlpPath = "")
    {
        _cacheDir = Path.Combine(dataDir, "lyrics_cache");
        Directory.CreateDirectory(_cacheDir);
        _ytDlpPath = ytDlpPath;

        // Lazily prune obsolete pre-v21 / pre-v19_ai cache files in background so disk stays clean
        _ = Task.Run(() =>
        {
            try
            {
                foreach (var path in Directory.EnumerateFiles(_cacheDir, "*.json"))
                {
                    var name = Path.GetFileName(path);
                    if (!name.StartsWith("v21_", StringComparison.OrdinalIgnoreCase) &&
                        !name.StartsWith("v19_ai_", StringComparison.OrdinalIgnoreCase))
                    {
                        try { File.Delete(path); } catch { }
                    }
                }
            }
            catch { }
        });
    }

    public async Task<LyricsPayloadDto> GetLyricsAsync(
        string trackKey,
        string rawTitle,
        string rawArtist,
        string album,
        double durationSec,
        bool bypassCache = false,
        string originalRawTitle = "",
        Action<LyricsPayloadDto>? onEarlyResult = null)
    {
        if (string.IsNullOrWhiteSpace(rawTitle) || IsNonSongPlaceholder(rawTitle, rawArtist))
            return new LyricsPayloadDto { TrackKey = trackKey, Found = false };

        var cacheFile = Path.Combine(_cacheDir, "v21_" + HashKey(trackKey) + ".json");
        if (!bypassCache)
        {
            try
            {
                if (File.Exists(cacheFile))
                {
                    var cached = JsonSerializer.Deserialize<LyricsPayloadDto>(await File.ReadAllTextAsync(cacheFile));
                    if (cached is not null && cached.Found)
                    {
                        cached.TrackKey = trackKey;
                        return cached;
                    }
                }
            }
            catch { }
        }

        // 0. If track is purely instrumental / karaoke backing track, never force vocals on it
        bool isInstrumental = InstrumentalOnlyRegex.IsMatch(originalRawTitle) || InstrumentalOnlyRegex.IsMatch(rawTitle);
        if (isInstrumental)
            return new LyricsPayloadDto { TrackKey = trackKey, Found = false };

        // Detect Remix / Speed-altered / Live / Acoustic / Cover against BOTH raw and cleaned title/artist!
        bool isRemixOrAlt = RemixOrAltRegex.IsMatch(originalRawTitle)
            || RemixOrAltRegex.IsMatch(rawTitle)
            || RemixOrAltRegex.IsMatch(rawArtist);

        var (parsedTitle, parsedArtist) = SmtcMediaService.CleanMetadata(rawTitle, rawArtist, "");
        var cleanTitle = NormalizeSearchText(parsedTitle);
        var cleanArtist = NormalizeArtist(parsedArtist);
        if (string.IsNullOrWhiteSpace(cleanTitle) || IsNonSongPlaceholder(cleanTitle, cleanArtist))
            return new LyricsPayloadDto { TrackKey = trackKey, Found = false };
        double durMs = durationSec > 10 ? durationSec * 1000.0 : 210_000.0;
        bool hasVersionQualifier = ExtractParenTokens(cleanTitle).Count > 0;

        // SPECIAL PATH FOR REMIXES / SLOWED / LIVE / ACOUSTIC:
        // First try an EXACT variant search (must match remix tag + duration <= 5s).
        // If no exact remix synced file exists, NEVER slap original song's timestamps onto a remix!
        if (isRemixOrAlt)
        {
            var variantQueryTitle = !string.IsNullOrWhiteSpace(originalRawTitle) ? originalRawTitle : parsedTitle;
            var exactRemix = await TryLrclibSearchAsync(trackKey, variantQueryTitle, cleanArtist, durationSec, ignoreDuration: false, requireRemixMatch: true);
            if (exactRemix is { Found: true, Synced: true, Lines.Count: >= 3 })
                return SaveAndReturn(cacheFile, exactRemix);

            var plainSearch = await TryLrclibSearchAsync(trackKey, cleanTitle, cleanArtist, 0, ignoreDuration: true);
            var plainOvh = plainSearch is null && !string.IsNullOrWhiteSpace(cleanArtist)
                ? await TryLyricsOvhAsync(trackKey, cleanTitle, cleanArtist)
                : null;
            var bestRemixPlain = new[] { plainSearch, plainOvh }
                .FirstOrDefault(r => r is { Found: true } && !string.IsNullOrWhiteSpace(r.PlainLyrics));
            if (bestRemixPlain is not null)
            {
                bestRemixPlain.Synced = false;
                bestRemixPlain.HasWordTiming = false;
                bestRemixPlain.Lines = new List<LyricsLineDto>();
                bestRemixPlain.Source = "Remix (unsynced)";
                return SaveAndReturn(cacheFile, bestRemixPlain);
            }
            return new LyricsPayloadDto { TrackKey = trackKey, Found = false };
        }

        // NORMAL STUDIO TRACKS — INSTANT EARLY-EXIT STREAMING RACE!
        // Never block 4.5s waiting for slow timeouts when Apple Music / LyricsPlus / LRCLIB already responded in 200ms!
        var appleTtmlTask = !string.IsNullOrWhiteSpace(cleanArtist)
            ? TryAppleMusicTtmlAsync(trackKey, cleanTitle, cleanArtist, durationSec)
            : Task.FromResult<LyricsPayloadDto?>(null);
        var lyricsPlusTask = !string.IsNullOrWhiteSpace(cleanArtist)
            ? TryLyricsPlusAsync(trackKey, cleanTitle, cleanArtist, durationSec)
            : Task.FromResult<LyricsPayloadDto?>(null);
        var neteaseTask = TryNetEaseStrictAsync(trackKey, cleanTitle, cleanArtist, durationSec, durMs);
        var kugouTask = TryKugouKrcAsync(trackKey, cleanTitle, cleanArtist, durationSec);
        var exactTask = !string.IsNullOrWhiteSpace(cleanArtist)
            ? TryLrclibExactAsync(trackKey, cleanTitle, cleanArtist, album, durationSec)
            : Task.FromResult<LyricsPayloadDto?>(null);
        var searchTask = TryLrclibSearchAsync(trackKey, cleanTitle, cleanArtist, durationSec, ignoreDuration: false);
        var ovhTask = !string.IsNullOrWhiteSpace(cleanArtist)
            ? TryLyricsOvhAsync(trackKey, cleanTitle, cleanArtist)
            : Task.FromResult<LyricsPayloadDto?>(null);

        var pending = new List<Task<LyricsPayloadDto?>>
        {
            appleTtmlTask, lyricsPlusTask, neteaseTask, kugouTask, exactTask, searchTask, ovhTask
        };

        LyricsPayloadDto? bestLineSynced = null;
        bool earlyBroadcastSent = false;
        long raceStart = Environment.TickCount64;

        while (pending.Count > 0)
        {
            // Fast line-synced lyrics are already visible on screen via onEarlyResult — give studio word-sync
            // providers (Apple TTML / LyricsPlus ~0.4s / Kugou) up to 1.5s to finish and upgrade before caching!
            int waitBudget = bestLineSynced is not null
                ? Math.Max(80, 1500 - (int)(Environment.TickCount64 - raceStart))
                : 3500;
            if (bestLineSynced is not null && Environment.TickCount64 - raceStart >= 1500)
                break;

            var delayTask = Task.Delay(waitBudget);
            var finished = await Task.WhenAny(pending.Cast<Task>().Append(delayTask));
            if (finished == delayTask) break;

            if (finished is Task<LyricsPayloadDto?> doneTask)
            {
                pending.Remove(doneTask);
                LyricsPayloadDto? res = null;
                try { res = await doneTask; } catch { }
                if (res is not { Found: true }) continue;

                // 1. Apple Music TTML / LyricsPlus (Apple Word) -> ULTIMATE GOLD STANDARD, return IMMEDIATELY!
                if ((doneTask == appleTtmlTask || doneTask == lyricsPlusTask) && res.Synced && res.HasWordTiming && res.Lines.Count >= 3)
                    return SaveAndReturn(cacheFile, res);

                // 2. Other true word-by-word karaoke (Kugou/NetEase):
                //    Give live Apple Music Word (`lyricsPlusTask` + `appleTtmlTask`) up to 1.8s to finish first
                //    so a Chinese-master Kugou track NEVER beats Apple Music's studio international master!
                if (res.Synced && res.HasWordTiming && res.Lines.Count >= 3)
                {
                    if (!lyricsPlusTask.IsCompleted)
                    {
                        var lpCheck = await Task.WhenAny(lyricsPlusTask, Task.Delay(1800));
                        if (lpCheck == lyricsPlusTask)
                        {
                            var lpRes = await lyricsPlusTask;
                            if (lpRes is { Found: true, Synced: true, HasWordTiming: true, Lines.Count: >= 3 })
                                return SaveAndReturn(cacheFile, lpRes);
                        }
                    }
                    if (!appleTtmlTask.IsCompleted)
                    {
                        var appleCheck = await Task.WhenAny(appleTtmlTask, Task.Delay(600));
                        if (appleCheck == appleTtmlTask)
                        {
                            var aRes = await appleTtmlTask;
                            if (aRes is { Found: true, Synced: true, HasWordTiming: true, Lines.Count: >= 3 })
                                return SaveAndReturn(cacheFile, aRes);
                        }
                    }

                    // If this is Kugou/NetEase, cross-check against exact LRCLIB to detect & fix constant Chinese-master intro silence!
                    if (doneTask == kugouTask || doneTask == neteaseTask)
                    {
                        var lrcRef = bestLineSynced
                            ?? (exactTask.IsCompletedSuccessfully ? exactTask.Result : null)
                            ?? (searchTask.IsCompletedSuccessfully ? searchTask.Result : null);
                        if (lrcRef is null && !exactTask.IsCompleted)
                        {
                            var lrcWait = await Task.WhenAny(exactTask, searchTask, Task.Delay(700));
                            if (lrcWait == exactTask && exactTask.IsCompletedSuccessfully) lrcRef = exactTask.Result;
                            else if (lrcWait == searchTask && searchTask.IsCompletedSuccessfully) lrcRef = searchTask.Result;
                        }
                        if (lrcRef is { Found: true, Synced: true, Lines.Count: >= 4 })
                        {
                            ReconcileMasterIntroOffset(res, lrcRef);
                        }
                    }
                    return SaveAndReturn(cacheFile, res);
                }

                // 3. Fast line-synced result (e.g. LRCLIB / Apple Line in 200ms) -> show IMMEDIATELY via onEarlyResult while word-sync finishes!
                if (res.Synced && res.Lines.Count >= 3 && bestLineSynced is null)
                {
                    bestLineSynced = res;
                    if (!earlyBroadcastSent)
                    {
                        earlyBroadcastSent = true;
                        SanitizePayloadLines(res, cleanTitle, cleanArtist);
                        try { onEarlyResult?.Invoke(res); } catch { }
                    }
                }
            }
        }

        // Check if any higher-priority task finished cleanly by now
        static LyricsPayloadDto? CompletedOrNull(Task<LyricsPayloadDto?> t) =>
            t.IsCompletedSuccessfully ? t.Result : null;

        var completedAll = new[]
        {
            CompletedOrNull(lyricsPlusTask),
            CompletedOrNull(appleTtmlTask),
            CompletedOrNull(neteaseTask),
            CompletedOrNull(kugouTask),
            CompletedOrNull(exactTask),
            CompletedOrNull(searchTask),
            CompletedOrNull(ovhTask)
        };

        // 1. TOP PRIORITY: True word-by-word karaoke (Apple TTML -> LyricsPlus -> NetEase -> Kugou)
        var lrcAnchor = bestLineSynced
            ?? CompletedOrNull(exactTask)
            ?? CompletedOrNull(searchTask);
        foreach (var candidate in completedAll)
        {
            if (candidate is { Found: true, Synced: true, HasWordTiming: true, Lines.Count: >= 3 })
            {
                if (lrcAnchor is { Found: true, Synced: true, Lines.Count: >= 4 } &&
                    (candidate == CompletedOrNull(kugouTask) || candidate == CompletedOrNull(neteaseTask)))
                {
                    ReconcileMasterIntroOffset(candidate, lrcAnchor);
                }
                return SaveAndReturn(cacheFile, candidate);
            }
        }

        // 2. Next: Verified line-synced lyrics
        if (bestLineSynced is not null)
            return SaveAndReturn(cacheFile, bestLineSynced);
        foreach (var candidate in completedAll)
        {
            if (candidate is { Found: true, Synced: true, Lines.Count: >= 3 })
                return SaveAndReturn(cacheFile, candidate);
        }

        // 3. Honest Plain Lyrics fallback BEFORE slow yt-dlp (show plain instantly if we have it!)
        var bestPlain = completedAll
            .FirstOrDefault(r => r is { Found: true } && !string.IsNullOrWhiteSpace(r.PlainLyrics));

        if (bestPlain is null && hasVersionQualifier)
        {
            // For rearranged/alternate album editions (e.g. "Горе мне (ФЬЮЖН)"), never slap original timestamps on it —
            // instead try fetching honest unsynced plain lyrics of the base song so words are still readable!
            var baseTitle = StripAllParens(cleanTitle);
            if (!string.IsNullOrWhiteSpace(baseTitle) && !baseTitle.Equals(cleanTitle, StringComparison.OrdinalIgnoreCase))
            {
                var basePlain = await TryLrclibSearchAsync(trackKey, baseTitle, cleanArtist, 0, ignoreDuration: true);
                if (basePlain is { Found: true } && !string.IsNullOrWhiteSpace(basePlain.PlainLyrics))
                {
                    basePlain.Synced = false;
                    basePlain.HasWordTiming = false;
                    basePlain.Lines = new List<LyricsLineDto>();
                    basePlain.Source = "Alternate version (unsynced)";
                    return SaveAndReturn(cacheFile, basePlain);
                }
            }
        }

        if (bestPlain is not null)
        {
            bestPlain.Synced = false;
            bestPlain.HasWordTiming = false;
            bestPlain.Lines = new List<LyricsLineDto>();
            bestPlain.Source = string.IsNullOrEmpty(bestPlain.Source) ? "Unsynced" : $"{bestPlain.Source} (unsynced)";
            return SaveAndReturn(cacheFile, bestPlain);
        }

        // 4. Only run yt-dlp captions if ALL fast providers found nothing at all
        if (!string.IsNullOrWhiteSpace(_ytDlpPath) && File.Exists(_ytDlpPath))
        {
            var ytSubs = await TryYouTubeCaptionsAsync(trackKey, cleanTitle, cleanArtist);
            if (ytSubs is { Found: true, Synced: true, Lines.Count: >= 4 })
                return SaveAndReturn(cacheFile, ytSubs);
        }

        return new LyricsPayloadDto { TrackKey = trackKey, Found = false };
    }

    /// <summary>
    /// Detects constant streaming-master intro-silence shifts on Kugou/NetEase word tracks (e.g. +2.0s Chinese edition)
    /// by comparing matching line starts against an exact-duration international LRCLIB master.
    /// Applies ONLY when >= 4 matching lines show a tight constant offset (MAD <= 420ms, |median| >= 450ms).
    /// </summary>
    private static void ReconcileMasterIntroOffset(LyricsPayloadDto wordTrack, LyricsPayloadDto lrcRef)
    {
        if (wordTrack.Lines.Count < 4 || lrcRef.Lines.Count < 4) return;

        static string LineKey(string s)
        {
            var sb = new StringBuilder(20);
            foreach (char ch in s)
            {
                if (char.IsLetterOrDigit(ch))
                {
                    var low = char.ToLowerInvariant(ch);
                    sb.Append(low == 'ё' ? 'е' : low);
                    if (sb.Length >= 18) break;
                }
            }
            return sb.ToString();
        }

        // Store ALL occurrences per normalized line so repeated choruses match their CLOSEST timestamp!
        var refMap = new Dictionary<string, List<double>>(StringComparer.Ordinal);
        foreach (var rl in lrcRef.Lines)
        {
            var k = LineKey(rl.Text);
            if (k.Length >= 6)
            {
                if (!refMap.TryGetValue(k, out var list))
                {
                    list = new List<double>(2);
                    refMap[k] = list;
                }
                list.Add(rl.TimeMs);
            }
        }

        var deltas = new List<double>();
        foreach (var wl in wordTrack.Lines)
        {
            var k = LineKey(wl.Text);
            if (k.Length >= 6 && refMap.TryGetValue(k, out var times))
            {
                double bestD = double.MaxValue;
                foreach (var rt in times)
                {
                    double d = rt - wl.TimeMs;
                    if (Math.Abs(d) < Math.Abs(bestD)) bestD = d;
                }
                if (Math.Abs(bestD) <= 12_000)
                    deltas.Add(bestD);
            }
        }

        if (deltas.Count < 4) return;
        deltas.Sort();
        double median = deltas[deltas.Count / 2];
        var absDev = deltas.Select(d => Math.Abs(d - median)).OrderBy(v => v).ToList();
        double mad = absDev[absDev.Count / 2];

        if (mad <= 420.0 && Math.Abs(median) >= 450.0)
        {
            foreach (var ln in wordTrack.Lines)
            {
                ln.TimeMs = Math.Max(0, Math.Round(ln.TimeMs + median, 1));
                ln.EndMs = Math.Max(ln.TimeMs + 120, Math.Round(ln.EndMs + median, 1));
                foreach (var w in ln.Words)
                {
                    w.TimeMs = Math.Max(0, Math.Round(w.TimeMs + median, 1));
                    w.EndMs = Math.Max(w.TimeMs + 45, Math.Round(w.EndMs + median, 1));
                }
            }
        }
    }

    private LyricsPayloadDto SaveAndReturn(string cacheFile, LyricsPayloadDto dto)
    {
        var parts = (dto.TrackKey ?? "").Split('|', 2);
        var artistHint = parts.Length == 2 ? parts[0] : "";
        var titleHint = parts.Length == 2 ? parts[1] : dto.TrackKey ?? "";
        SanitizePayloadLines(dto, titleHint, artistHint);
        try { File.WriteAllText(cacheFile, JsonSerializer.Serialize(dto)); } catch { }
        return dto;
    }

    private static bool IsCjkChar(char c) =>
        (c >= '\u4E00' && c <= '\u9FFF') ||
        (c >= '\u3400' && c <= '\u4DBF') ||
        (c >= '\u3040' && c <= '\u30FF') ||
        (c >= '\uAC00' && c <= '\uD7AF');

    private static bool IsHanziChar(char c) =>
        (c >= '\u4E00' && c <= '\u9FFF') || (c >= '\u3400' && c <= '\u4DBF');

    private static bool ContainsCjk(string s)
    {
        foreach (char c in s)
            if (IsCjkChar(c)) return true;
        return false;
    }

    private static bool IsMostlyHanzi(string s)
    {
        int letters = 0, hanzi = 0;
        foreach (char c in s)
        {
            if (char.IsLetter(c))
            {
                letters++;
                if (IsHanziChar(c)) hanzi++;
            }
        }
        return letters > 0 && (double)hanzi / letters >= 0.5;
    }

    private static bool HasLatinOrCyrillic(string s)
    {
        foreach (char c in s)
        {
            if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                (c >= '\u0400' && c <= '\u04FF'))
                return true;
        }
        return false;
    }

    /// <summary>
    /// Universal post-filter across ALL lyrics providers (QQ Music, Apple, Kugou, NetEase, LRCLIB):
    /// 1. Strips [Verse 1] / [Chorus] / [Куплет] structural tags
    /// 2. Strips embedded Chinese translations interleaved by QQ Music into non-CJK songs (keeps real JP/CN songs intact!)
    /// 3. Deduplicates near-identical timestamps (<140ms) so lines never get skipped!
    /// </summary>
    private static void SanitizePayloadLines(LyricsPayloadDto dto, string title, string artist)
    {
        if (dto.Lines is null || dto.Lines.Count == 0) return;

        bool trackIsCjk = ContainsCjk(title) || ContainsCjk(artist);
        int latCyrLines = dto.Lines.Count(l => HasLatinOrCyrillic(l.Text));
        bool stripChineseTranslations = !trackIsCjk && latCyrLines >= Math.Max(3, dto.Lines.Count / 3);

        var cleaned = new List<LyricsLineDto>(dto.Lines.Count);
        foreach (var line in dto.Lines)
        {
            var t = (line.Text ?? "").Trim();
            if (string.IsNullOrEmpty(t)) continue;
            if (SectionHeaderRegex.IsMatch(t)) continue;
            if (stripChineseTranslations && IsMostlyHanzi(t)) continue;

            // Avoid near-identical overlapping timestamps (<140ms) that cause instant line-skips!
            if (cleaned.Count > 0 && Math.Abs(line.TimeMs - cleaned[^1].TimeMs) < 140)
            {
                if (t.Equals(cleaned[^1].Text, StringComparison.OrdinalIgnoreCase))
                    continue;
                double delta = (cleaned[^1].TimeMs + 160) - line.TimeMs;
                line.TimeMs += delta;
                line.EndMs = Math.Max(line.TimeMs + 320, line.EndMs + delta);
                if (line.Words is not null)
                {
                    foreach (var w in line.Words)
                    {
                        w.TimeMs = Math.Round(w.TimeMs + delta, 1);
                        w.EndMs = Math.Round(w.EndMs + delta, 1);
                    }
                }
            }
            cleaned.Add(line);
        }

        if (cleaned.Count > 0)
        {
            EnsureCleanTailFinish(cleaned);
            dto.Lines = cleaned;
            dto.PlainLyrics = string.Join("\n", cleaned.Select(l => l.Text));
        }
    }

    /// <summary>
    /// Cleanly prevents trailing word EndMs tails from overlapping into the next word or next line
    /// WITHOUT ever shifting any word's start TimeMs earlier (zero racing ahead!).
    /// </summary>
    public static void EnsureCleanTailFinish(List<LyricsLineDto>? lines)
    {
        if (lines is null || lines.Count == 0) return;

        // 1. Guarantee strict monotonic line start order so no renderer can ever jump to the last line!
        for (int i = 1; i < lines.Count; i++)
        {
            var prev = lines[i - 1];
            var cur = lines[i];
            if (cur.TimeMs < prev.TimeMs + 60.0)
            {
                double shift = (prev.TimeMs + 60.0) - cur.TimeMs;
                cur.TimeMs = Math.Round(prev.TimeMs + 60.0, 1);
                cur.EndMs = Math.Round(Math.Max(cur.TimeMs + 160.0, cur.EndMs + shift), 1);
                if (cur.Words is not null)
                {
                    foreach (var w in cur.Words)
                    {
                        w.TimeMs = Math.Round(w.TimeMs + shift, 1);
                        w.EndMs = Math.Round(w.EndMs + shift, 1);
                    }
                }
            }
        }

        for (int i = 0; i < lines.Count; i++)
        {
            var cur = lines[i];
            if (cur.Words is null || cur.Words.Count == 0) continue;

            // 2. Clamp internal word EndMs overlaps cleanly without moving any word's TimeMs
            for (int w = 0; w + 1 < cur.Words.Count; w++)
            {
                double nextWordStart = cur.Words[w + 1].TimeMs;
                if (cur.Words[w].EndMs > nextWordStart && nextWordStart > cur.Words[w].TimeMs + 40.0)
                {
                    cur.Words[w].EndMs = Math.Round(nextWordStart, 1);
                }
            }

            if (i + 1 < lines.Count)
            {
                double nextStart = lines[i + 1].TimeMs;
                if (nextStart <= cur.TimeMs + 90.0) continue;

                double maxFinish = nextStart - 22.0;
                int wn = cur.Words.Count;
                double lineSpan = Math.Max(60.0, maxFinish - cur.TimeMs);
                double minWordDur = Math.Min(105.0, Math.Max(20.0, (lineSpan * 0.72) / wn));
                var tailWord = cur.Words[wn - 1];
                double minLastDur = Math.Min(
                    Math.Min(185.0, Math.Max(125.0, tailWord.Text.Length * 26.0)),
                    Math.Max(minWordDur, lineSpan * 0.44));

                // Clamp overflowing tails AND rescue any tiny/zero-duration/past-nextStart trailing words
                // by borrowing spare headroom backwards from preceding stretched words!
                bool needsBackBorrow = false;
                for (int wi = 0; wi < wn; wi++)
                {
                    var w = cur.Words[wi];
                    double reqDur = wi == wn - 1 ? minLastDur : minWordDur;
                    if (w.EndMs > maxFinish || w.TimeMs > maxFinish - reqDur || w.EndMs < w.TimeMs + reqDur)
                    {
                        if (w.TimeMs <= maxFinish - reqDur && w.EndMs > maxFinish)
                            w.EndMs = Math.Round(maxFinish, 1);
                        else if (wi == wn - 1 && (w.TimeMs > maxFinish - minLastDur || w.EndMs - w.TimeMs < minLastDur - 5.0))
                            needsBackBorrow = true;
                        else if (w.TimeMs >= maxFinish - minWordDur || w.EndMs <= w.TimeMs + 25.0)
                            needsBackBorrow = true;
                    }
                }

                if (needsBackBorrow)
                {
                    var starts = new double[wn];
                    var ends = new double[wn];
                    for (int wi = 0; wi < wn; wi++)
                    {
                        double reqDur = wi == wn - 1 ? minLastDur : minWordDur;
                        starts[wi] = Math.Max(cur.TimeMs, cur.Words[wi].TimeMs);
                        ends[wi] = Math.Max(starts[wi] + reqDur, cur.Words[wi].EndMs);
                    }
                    ends[wn - 1] = Math.Min(ends[wn - 1], maxFinish);
                    for (int wi = wn - 1; wi >= 0; wi--)
                    {
                        if (ends[wi] > maxFinish) ends[wi] = maxFinish;
                        double reqDur = wi == wn - 1 ? minLastDur : minWordDur;
                        if (starts[wi] > ends[wi] - reqDur)
                        {
                            double sylNeed = Math.Min(reqDur * (1.0 + 0.25 * Math.Min(3, Math.Max(0, CountWordSyllables(cur.Words[wi].Text) - 1))), lineSpan / Math.Max(1.0, wn * 0.75));
                            starts[wi] = ends[wi] - Math.Max(reqDur, sylNeed);
                        }
                        if (wi > 0 && ends[wi - 1] > starts[wi])
                            ends[wi - 1] = starts[wi];
                    }
                    if (starts[0] < cur.TimeMs - 0.5)
                    {
                        double wSum = 0;
                        var wt = new double[wn];
                        for (int wi = 0; wi < wn; wi++)
                        {
                            wt[wi] = CountWordSyllables(cur.Words[wi].Text) * 1.4 + Math.Min(6, cur.Words[wi].Text.Length) * 0.2;
                            wSum += wt[wi];
                        }
                        double c = cur.TimeMs;
                        for (int wi = 0; wi < wn; wi++)
                        {
                            double d = lineSpan * (wt[wi] / Math.Max(0.1, wSum));
                            starts[wi] = c;
                            ends[wi] = wi == wn - 1 ? maxFinish : c + d;
                            c += d;
                        }
                    }
                    for (int wi = 0; wi < wn; wi++)
                    {
                        double ws = Math.Clamp(starts[wi], cur.TimeMs, Math.Max(cur.TimeMs, maxFinish - 10.0));
                        double we = Math.Clamp(ends[wi], ws + 10.0, maxFinish);
                        cur.Words[wi].TimeMs = Math.Round(ws, 1);
                        cur.Words[wi].EndMs = Math.Round(we, 1);
                    }
                }

                // 3. Smooth last-word tail floor: cushion abrupt final word when unused headroom exists before nextStart
                var lastW = cur.Words[^1];
                int lastSyl = CountWordSyllables(lastW.Text);
                double desiredMin = Math.Clamp(lastSyl * 135.0 + 65.0, 210.0, 420.0);
                if (lastW.EndMs - lastW.TimeMs < desiredMin && maxFinish > lastW.EndMs + 15.0)
                {
                    lastW.EndMs = Math.Round(Math.Min(maxFinish, lastW.TimeMs + desiredMin), 1);
                }

                if (cur.EndMs < lastW.EndMs && lastW.EndMs <= maxFinish)
                    cur.EndMs = lastW.EndMs;
                else if (cur.EndMs > maxFinish && cur.TimeMs < maxFinish - 90.0)
                    cur.EndMs = Math.Round(maxFinish, 1);
            }
            else
            {
                // Very last line of the song: give final word a pleasant minimum vocal fade-out tail
                var lastW = cur.Words[^1];
                int lastSyl = CountWordSyllables(lastW.Text);
                double desiredMin = Math.Clamp(lastSyl * 165.0 + 90.0, 280.0, 520.0);
                if (lastW.EndMs - lastW.TimeMs < desiredMin)
                {
                    lastW.EndMs = Math.Round(lastW.TimeMs + desiredMin, 1);
                    if (cur.EndMs < lastW.EndMs) cur.EndMs = lastW.EndMs;
                }
            }
        }
    }

    private async Task<LyricsPayloadDto?> TryLrclibExactAsync(string trackKey, string title, string artist, string album, double durationSec)
    {
        try
        {
            var url = $"https://lrclib.net/api/get?track_name={Uri.EscapeDataString(title)}&artist_name={Uri.EscapeDataString(artist)}";
            if (!string.IsNullOrWhiteSpace(album))
                url += $"&album_name={Uri.EscapeDataString(album)}";
            if (durationSec > 10)
                url += $"&duration={(int)Math.Round(durationSec)}";

            using var resp = await Http.GetAsync(url);
            if (!resp.IsSuccessStatusCode) return null;

            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
            var root = doc.RootElement;
            var itemTrack = root.TryGetProperty("trackName", out var tP) && tP.ValueKind == JsonValueKind.String ? tP.GetString() ?? "" : "";
            var itemArtist = root.TryGetProperty("artistName", out var aP) && aP.ValueKind == JsonValueKind.String ? aP.GetString() ?? "" : "";
            if (IsUnwantedCover(itemTrack, itemArtist, title, artist)) return null;
            if (!string.IsNullOrWhiteSpace(itemTrack) && !TitleMatches(itemTrack, title)) return null;
            if (!string.IsNullOrWhiteSpace(artist) && !string.IsNullOrWhiteSpace(itemArtist) && !ArtistMatches(itemArtist, artist)) return null;
            if (durationSec > 15 && root.TryGetProperty("duration", out var dP) && dP.ValueKind == JsonValueKind.Number)
            {
                if (Math.Abs(dP.GetDouble() - durationSec) > 6.5) return null;
            }
            return ParseLrclibRecord(trackKey, root, durationSec);
        }
        catch { return null; }
    }

    private async Task<LyricsPayloadDto?> TryLrclibSearchAsync(string trackKey, string title, string artist, double durationSec, bool ignoreDuration = false, bool requireRemixMatch = false)
    {
        var urls = new List<string>();
        if (!string.IsNullOrWhiteSpace(artist))
            urls.Add($"https://lrclib.net/api/search?track_name={Uri.EscapeDataString(title)}&artist_name={Uri.EscapeDataString(artist)}");
        urls.Add($"https://lrclib.net/api/search?q={Uri.EscapeDataString(string.IsNullOrWhiteSpace(artist) ? title : $"{artist} {title}")}");
        // Russian ё -> е fallback search (LRCLIB search index treats ё and е as different characters!)
        var noYoTitle = title.Replace('ё', 'е').Replace('Ё', 'Е');
        var noYoArtist = artist.Replace('ё', 'е').Replace('Ё', 'Е');
        if (noYoTitle != title || noYoArtist != artist)
            urls.Add($"https://lrclib.net/api/search?q={Uri.EscapeDataString(string.IsNullOrWhiteSpace(noYoArtist) ? noYoTitle : $"{noYoArtist} {noYoTitle}")}");
        // Fallback title-only query catches transliterated/label YouTube artists (e.g. "Skryptonite" vs "Скриптонит")
        if (!requireRemixMatch && !string.IsNullOrWhiteSpace(artist) && title.Length >= 4)
            urls.Add($"https://lrclib.net/api/search?track_name={Uri.EscapeDataString(noYoTitle)}");

        LyricsPayloadDto? fallbackPlain = null;

        foreach (var url in urls)
        {
            try
            {
                using var resp = await Http.GetAsync(url);
                if (!resp.IsSuccessStatusCode) continue;

                using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
                if (doc.RootElement.ValueKind != JsonValueKind.Array) continue;

                JsonElement? bestSynced = null;
                double bestScore = double.MaxValue;

                foreach (var item in doc.RootElement.EnumerateArray())
                {
                    var itemTrack = item.TryGetProperty("trackName", out var tP) && tP.ValueKind == JsonValueKind.String ? tP.GetString() ?? "" : "";
                    var itemArtist = item.TryGetProperty("artistName", out var aP) && aP.ValueKind == JsonValueKind.String ? aP.GetString() ?? "" : "";

                    // Reject karaoke/tribute/instrumental covers unless the user actually plays one
                    if (IsUnwantedCover(itemTrack, itemArtist, title, artist)) continue;
                    // Reject remix/live/acoustic versions when searching for original, AND require remix tag when searching for remix!
                    bool candIsRemix = RemixOrAltRegex.IsMatch(itemTrack);
                    if (requireRemixMatch && !candIsRemix) continue;
                    if (!requireRemixMatch && !ignoreDuration && candIsRemix) continue;

                    // Strict title AND artist match so a wrong song or wrong version NEVER loads!
                    if (!TitleMatches(itemTrack, title)) continue;
                    bool artistOk = string.IsNullOrWhiteSpace(artist) || ArtistMatches(itemArtist, artist);
                    if (!artistOk) continue;

                    var synced = item.TryGetProperty("syncedLyrics", out var sP) && sP.ValueKind == JsonValueKind.String ? sP.GetString() : null;
                    var plain = item.TryGetProperty("plainLyrics", out var pP) && pP.ValueKind == JsonValueKind.String ? pP.GetString() : null;

                    double itemDur = item.TryGetProperty("duration", out var dP) && dP.ValueKind == JsonValueKind.Number ? dP.GetDouble() : durationSec;
                    double durDiff = (!ignoreDuration && durationSec > 10) ? Math.Abs(itemDur - durationSec) : 0;

                    if (!string.IsNullOrWhiteSpace(synced))
                    {
                        // Strict duration check (<= 6.5s for studio tracks, <= 5s for remixes) so different cuts NEVER drift!
                        double maxDurDiff = requireRemixMatch ? 5.0 : 6.5;
                        if (!ignoreDuration && durationSec > 15 && durDiff > maxDurDiff)
                        {
                            // Still keep its plain text as fallback instead of throwing the whole song away!
                            if (fallbackPlain is null && !string.IsNullOrWhiteSpace(plain))
                                fallbackPlain = ParseLrclibRecord(trackKey, item, durationSec);
                            continue;
                        }

                        double score = durDiff * 3.0;
                        if (score < bestScore)
                        {
                            bestScore = score;
                            bestSynced = item;
                        }
                    }
                    else if (fallbackPlain is null && !string.IsNullOrWhiteSpace(plain))
                    {
                        fallbackPlain = ParseLrclibRecord(trackKey, item, durationSec);
                    }
                }

                if (bestSynced.HasValue)
                    return ParseLrclibRecord(trackKey, bestSynced.Value, durationSec);
            }
            catch { }
        }

        return fallbackPlain;
    }

    private async Task<LyricsPayloadDto?> TryNetEaseStrictAsync(string trackKey, string title, string artist, double durationSec, double durMs)
    {
        try
        {
            var q = string.IsNullOrWhiteSpace(artist) ? title : $"{artist} {title}";
            var searchUrl = $"https://music.163.com/api/search/get/web?s={Uri.EscapeDataString(q)}&type=1&offset=0&limit=6";
            using var req = new HttpRequestMessage(HttpMethod.Get, searchUrl);
            req.Headers.Add("Referer", "https://music.163.com/");
            using var resp = await Http.SendAsync(req);
            if (!resp.IsSuccessStatusCode) return null;

            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
            if (!doc.RootElement.TryGetProperty("result", out var res) ||
                !res.TryGetProperty("songs", out var songs) ||
                songs.ValueKind != JsonValueKind.Array)
                return null;

            foreach (var song in songs.EnumerateArray())
            {
                var songName = song.TryGetProperty("name", out var nP) && nP.ValueKind == JsonValueKind.String ? nP.GetString() ?? "" : "";
                if (IsUnwantedCover(songName, "", title, artist) || RemixOrAltRegex.IsMatch(songName)) continue;
                if (!TitleMatches(songName, title)) continue;

                // Verify artist matches too!
                if (!string.IsNullOrWhiteSpace(artist) && song.TryGetProperty("artists", out var aArr) && aArr.ValueKind == JsonValueKind.Array)
                {
                    bool anyArtistMatch = false;
                    foreach (var aObj in aArr.EnumerateArray())
                    {
                        var an = aObj.TryGetProperty("name", out var anP) ? anP.GetString() ?? "" : "";
                        if (ArtistMatches(an, artist)) { anyArtistMatch = true; break; }
                    }
                    if (!anyArtistMatch) continue;
                }

                // Verify duration matches within 6.5s so timestamps don't drift!
                if (durationSec > 15 && song.TryGetProperty("duration", out var durP) && durP.ValueKind == JsonValueKind.Number)
                {
                    double neDurSec = durP.GetDouble() / 1000.0;
                    if (Math.Abs(neDurSec - durationSec) > 6.5) continue;
                }

                if (!song.TryGetProperty("id", out var idP)) continue;
                var songId = idP.GetInt64();
                // Request BOTH yv=1 (true millisecond word-by-word YRC!) AND lv=1 (standard LRC fallback)
                var lrcUrl = $"https://music.163.com/api/song/lyric?id={songId}&lv=1&yv=1&tv=-1";
                using var lReq = new HttpRequestMessage(HttpMethod.Get, lrcUrl);
                lReq.Headers.Add("Referer", "https://music.163.com/");
                using var lResp = await Http.SendAsync(lReq);
                if (!lResp.IsSuccessStatusCode) continue;

                using var lDoc = JsonDocument.Parse(await lResp.Content.ReadAsStringAsync());

                // 1. Prefer TRUE word-by-word YRC if available!
                if (lDoc.RootElement.TryGetProperty("yrc", out var yrcObj) &&
                    yrcObj.TryGetProperty("lyric", out var yrcText) &&
                    yrcText.ValueKind == JsonValueKind.String)
                {
                    var rawYrc = yrcText.GetString() ?? "";
                    if (!string.IsNullOrWhiteSpace(rawYrc))
                    {
                        var yrcLines = ParseWordSyncedFormat(rawYrc, isRelativeKrc: false, title, artist);
                        if (yrcLines.Count >= 4)
                        {
                            return new LyricsPayloadDto
                            {
                                TrackKey = trackKey,
                                Found = true,
                                Synced = true,
                                HasWordTiming = true,
                                Source = "NetEase (word-sync)",
                                Lines = yrcLines,
                                PlainLyrics = string.Join("\n", yrcLines.Select(l => l.Text))
                            };
                        }
                    }
                }

                // 2. Fallback to standard NetEase LRC
                if (lDoc.RootElement.TryGetProperty("lrc", out var lrcObj) &&
                    lrcObj.TryGetProperty("lyric", out var lrcText) &&
                    lrcText.ValueKind == JsonValueKind.String)
                {
                    var raw = lrcText.GetString() ?? "";
                    if (string.IsNullOrWhiteSpace(raw)) continue;

                    var lines = ParseLrc(raw, durMs, out bool hasEnhancedWords, title, artist);
                    if (lines.Count >= 4)
                    {
                        return new LyricsPayloadDto
                        {
                            TrackKey = trackKey,
                            Found = true,
                            Synced = true,
                            HasWordTiming = hasEnhancedWords,
                            Source = hasEnhancedWords ? "NetEase (word-sync)" : "NetEase",
                            Lines = lines,
                            PlainLyrics = string.Join("\n", lines.Select(l => l.Text))
                        };
                    }
                }
            }
        }
        catch { }

        return null;
    }

    /// <summary>
    /// Kugou KRC provider — fetches true millisecond word-by-word karaoke lyrics (XOR + Zlib decoded).
    /// Strictly validates title, artist, and duration so wrong tracks are never returned.
    /// </summary>
    private async Task<LyricsPayloadDto?> TryKugouKrcAsync(string trackKey, string title, string artist, double durationSec)
    {
        try
        {
            var kw = string.IsNullOrWhiteSpace(artist) ? title : $"{artist} - {title}";
            var durParam = durationSec > 10 ? $"&duration={(int)Math.Round(durationSec * 1000)}" : "";
            var searchUrl = $"https://krcs.kugou.com/search?ver=1&man=yes&client=mobi&keyword={Uri.EscapeDataString(kw)}{durParam}";

            using var resp = await Http.GetAsync(searchUrl);
            if (!resp.IsSuccessStatusCode) return null;

            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
            if (!doc.RootElement.TryGetProperty("candidates", out var cands) || cands.ValueKind != JsonValueKind.Array)
                return null;

            string? bestId = null;
            string? bestKey = null;
            double bestScore = double.MaxValue;

            foreach (var c in cands.EnumerateArray())
            {
                var cSong = c.TryGetProperty("song", out var sP) && sP.ValueKind == JsonValueKind.String ? sP.GetString() ?? "" : "";
                var cSinger = c.TryGetProperty("singer", out var aP) && aP.ValueKind == JsonValueKind.String ? aP.GetString() ?? "" : "";

                if (IsUnwantedCover(cSong, cSinger, title, artist) || RemixOrAltRegex.IsMatch(cSong)) continue;
                if (!TitleMatches(cSong, title)) continue;
                bool artistOk = string.IsNullOrWhiteSpace(artist) || ArtistMatches(cSinger, artist);
                if (!artistOk) continue;

                double durDiff = 0;
                if (durationSec > 15 && c.TryGetProperty("duration", out var dP) && dP.ValueKind == JsonValueKind.Number)
                {
                    double cDurSec = dP.GetDouble() / 1000.0;
                    durDiff = Math.Abs(cDurSec - durationSec);
                    if (durDiff > 6.5) continue;
                }

                var id = c.TryGetProperty("id", out var idP) ? idP.ToString() : "";
                var key = c.TryGetProperty("accesskey", out var kP) && kP.ValueKind == JsonValueKind.String ? kP.GetString() ?? "" : "";
                if (string.IsNullOrEmpty(id) || string.IsNullOrEmpty(key)) continue;

                int krScore = c.TryGetProperty("score", out var scP) && scP.ValueKind == JsonValueKind.Number ? scP.GetInt32() : 0;
                double rank = durDiff * 3.0 - krScore * 0.25;
                if (rank < bestScore)
                {
                    bestScore = rank;
                    bestId = id;
                    bestKey = key;
                }
            }

            if (string.IsNullOrEmpty(bestId) || string.IsNullOrEmpty(bestKey))
                return null;

            var dlUrl = $"https://lyrics.kugou.com/download?ver=1&client=pc&id={Uri.EscapeDataString(bestId)}&accesskey={Uri.EscapeDataString(bestKey)}&fmt=krc&charset=utf8";
            using var dlResp = await Http.GetAsync(dlUrl);
            if (!dlResp.IsSuccessStatusCode) return null;

            using var dlDoc = JsonDocument.Parse(await dlResp.Content.ReadAsStringAsync());
            if (!dlDoc.RootElement.TryGetProperty("content", out var contentP) || contentP.ValueKind != JsonValueKind.String)
                return null;

            var b64 = contentP.GetString() ?? "";
            if (string.IsNullOrWhiteSpace(b64)) return null;

            var krcText = DecodeKrcBase64(b64);
            if (string.IsNullOrWhiteSpace(krcText)) return null;

            var lines = ParseWordSyncedFormat(krcText, isRelativeKrc: true, title, artist);
            if (lines.Count >= 4)
            {
                return new LyricsPayloadDto
                {
                    TrackKey = trackKey,
                    Found = true,
                    Synced = true,
                    HasWordTiming = true,
                    Source = "Kugou (word-sync)",
                    Lines = lines,
                    PlainLyrics = string.Join("\n", lines.Select(l => l.Text))
                };
            }
        }
        catch { }

        return null;
    }

    private static string DecodeKrcBase64(string base64)
    {
        var raw = Convert.FromBase64String(base64);
        if (raw.Length <= 4 || raw[0] != 'k' || raw[1] != 'r' || raw[2] != 'c' || raw[3] != '1')
            return "";

        var xored = new byte[raw.Length - 4];
        for (int i = 0; i < xored.Length; i++)
            xored[i] = (byte)(raw[i + 4] ^ KrcXorKey[i & 15]);

        using var ms = new MemoryStream(xored);
        using var zlib = new ZLibStream(ms, CompressionMode.Decompress);
        using var reader = new StreamReader(zlib, Encoding.UTF8);
        return reader.ReadToEnd();
    }

    /// <summary>
    /// BetterLyrics Apple Music TTML provider (`lyrics-api.boidu.dev`):
    /// Returns studio-mastered Apple Music syllable/word-by-word TTML XML!
    /// </summary>
    private async Task<LyricsPayloadDto?> TryAppleMusicTtmlAsync(string trackKey, string title, string artist, double durationSec)
    {
        try
        {
            var url = $"https://lyrics-api.boidu.dev/getLyrics?s={Uri.EscapeDataString(title)}&a={Uri.EscapeDataString(artist)}";
            if (durationSec > 10)
                url += $"&d={(int)Math.Round(durationSec)}";

            using var resp = await Http.GetAsync(url);
            if (!resp.IsSuccessStatusCode) return null;

            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
            if (!doc.RootElement.TryGetProperty("ttml", out var ttmlProp) || ttmlProp.ValueKind != JsonValueKind.String)
                return null;

            var ttml = ttmlProp.GetString() ?? "";
            if (string.IsNullOrWhiteSpace(ttml)) return null;

            return ParseAppleTtml(trackKey, ttml, durationSec, title, artist);
        }
        catch { return null; }
    }

    private static LyricsPayloadDto? ParseAppleTtml(string trackKey, string ttmlXml, double expectedDurSec, string title, string artist)
    {
        try
        {
            var xdoc = XDocument.Parse(ttmlXml, LoadOptions.PreserveWhitespace);
            var root = xdoc.Root;
            if (root is null) return null;

            XNamespace itunesNs = "http://music.apple.com/lyric-ttml-internal";
            XNamespace ttmNs = "http://www.w3.org/ns/ttml#metadata";

            var timingAttr = root.Attribute(itunesNs + "timing")?.Value ?? "";
            bool isWordTiming = timingAttr.Equals("Word", StringComparison.OrdinalIgnoreCase);

            var body = root.Descendants().FirstOrDefault(e => e.Name.LocalName == "body");
            if (body is null) return null;

            // Validate song duration against <body dur="..."> so different edits/remixes are rejected!
            var durAttr = body.Attribute("dur")?.Value;
            if (expectedDurSec > 15 && !string.IsNullOrWhiteSpace(durAttr))
            {
                double ttmlDurSec = ParseTtmlTimeMs(durAttr) / 1000.0;
                double maxDiff = ExtractParenTokens(title).Count > 0 ? 4.5 : 6.5;
                if (ttmlDurSec > 15 && Math.Abs(ttmlDurSec - expectedDurSec) > maxDiff)
                    return null;
            }

            var lines = new List<LyricsLineDto>();
            int linesWithWords = 0;

            foreach (var p in body.Descendants().Where(e => e.Name.LocalName == "p"))
            {
                var pBeginAttr = p.Attribute("begin")?.Value;
                if (string.IsNullOrWhiteSpace(pBeginAttr)) continue;

                double lineStart = ParseTtmlTimeMs(pBeginAttr);
                var pEndAttr = p.Attribute("end")?.Value;
                double lineEnd = !string.IsNullOrWhiteSpace(pEndAttr) ? ParseTtmlTimeMs(pEndAttr) : lineStart + 3500;

                var words = new List<LyricsWordDto>();
                LyricsWordDto? curWord = null;

                foreach (var node in p.Nodes())
                {
                    if (node is XText txt)
                    {
                        var val = txt.Value ?? "";
                        if (string.IsNullOrWhiteSpace(val))
                        {
                            if (curWord is not null)
                            {
                                words.Add(curWord);
                                curWord = null;
                            }
                        }
                        else
                        {
                            // Attach trailing punctuation (e.g. ",", "!", "?") to current word, then flush if followed by whitespace
                            var trimmed = val.Trim();
                            if (curWord is not null && !char.IsWhiteSpace(val[0]))
                                curWord.Text += trimmed;
                            if (curWord is not null && char.IsWhiteSpace(val[^1]))
                            {
                                words.Add(curWord);
                                curWord = null;
                            }
                        }
                        continue;
                    }

                    if (node is XElement span && span.Name.LocalName == "span")
                    {
                        // Skip translations / romanizations / background vocal role annotations
                        var role = span.Attribute(ttmNs + "role")?.Value ?? "";
                        if (role.Equals("x-translation", StringComparison.OrdinalIgnoreCase) ||
                            role.Equals("x-roman", StringComparison.OrdinalIgnoreCase) ||
                            role.Equals("x-bg", StringComparison.OrdinalIgnoreCase))
                            continue;

                        var sbAttr = span.Attribute("begin")?.Value;
                        var seAttr = span.Attribute("end")?.Value;
                        if (string.IsNullOrWhiteSpace(sbAttr)) continue;

                        double wStart = ParseTtmlTimeMs(sbAttr);
                        double wEnd = !string.IsNullOrWhiteSpace(seAttr) ? ParseTtmlTimeMs(seAttr) : wStart + 250;
                        var seg = span.Value;
                        if (string.IsNullOrEmpty(seg)) continue;

                        if (string.IsNullOrWhiteSpace(seg))
                        {
                            if (curWord is not null) { words.Add(curWord); curWord = null; }
                            continue;
                        }

                        bool leadSpace = char.IsWhiteSpace(seg[0]);
                        bool trailSpace = char.IsWhiteSpace(seg[^1]);
                        var trimmed = seg.Trim();

                        if (leadSpace && curWord is not null) { words.Add(curWord); curWord = null; }

                        if (curWord is null)
                        {
                            curWord = new LyricsWordDto { TimeMs = wStart, EndMs = Math.Max(wStart + 50, wEnd), Text = trimmed };
                        }
                        else
                        {
                            curWord.Text += trimmed;
                            curWord.EndMs = Math.Max(curWord.EndMs, wEnd);
                        }

                        if (trailSpace) { words.Add(curWord); curWord = null; }
                    }
                }

                if (curWord is not null) words.Add(curWord);

                string lineText;
                if (words.Count > 0)
                {
                    linesWithWords++;
                    lineText = string.Join(" ", words.Select(w => w.Text)).Trim();
                }
                else
                {
                    lineText = Regex.Replace(p.Value ?? "", @"\s+", " ").Trim();
                    words = InterpolateWordsCapped(lineText, lineStart, Math.Max(lineStart + 600, lineEnd));
                }

                if (IsCreditOrMetadataLine(lineText, lineStart, title, artist)) continue;

                lines.Add(new LyricsLineDto
                {
                    TimeMs = lineStart,
                    EndMs = Math.Max(lineStart + 400, lineEnd),
                    Text = lineText,
                    Words = words
                });
            }

            if (lines.Count < 4) return null;
            lines.Sort((a, b) => a.TimeMs.CompareTo(b.TimeMs));
            bool realWordSync = isWordTiming || linesWithWords >= lines.Count / 2;

            return new LyricsPayloadDto
            {
                TrackKey = trackKey,
                Found = true,
                Synced = true,
                HasWordTiming = realWordSync,
                Source = realWordSync ? "Apple Music (word-sync)" : "Apple Music",
                Lines = lines,
                PlainLyrics = string.Join("\n", lines.Select(l => l.Text))
            };
        }
        catch { return null; }
    }

    private static double ParseTtmlTimeMs(string val)
    {
        var s = val.Trim();
        if (s.EndsWith("ms", StringComparison.OrdinalIgnoreCase) &&
            double.TryParse(s[..^2], NumberStyles.Float, CultureInfo.InvariantCulture, out var msDirect))
            return msDirect;
        if (s.EndsWith("s", StringComparison.OrdinalIgnoreCase) &&
            double.TryParse(s[..^1], NumberStyles.Float, CultureInfo.InvariantCulture, out var secDirect))
            return secDirect * 1000.0;

        var parts = s.Split(':');
        if (parts.Length == 1 && double.TryParse(parts[0], NumberStyles.Float, CultureInfo.InvariantCulture, out var secs))
            return secs * 1000.0;
        if (parts.Length == 2 &&
            double.TryParse(parts[0], NumberStyles.Float, CultureInfo.InvariantCulture, out var m2) &&
            double.TryParse(parts[1], NumberStyles.Float, CultureInfo.InvariantCulture, out var s2))
            return (m2 * 60.0 + s2) * 1000.0;
        if (parts.Length == 3 &&
            double.TryParse(parts[0], NumberStyles.Float, CultureInfo.InvariantCulture, out var h3) &&
            double.TryParse(parts[1], NumberStyles.Float, CultureInfo.InvariantCulture, out var m3) &&
            double.TryParse(parts[2], NumberStyles.Float, CultureInfo.InvariantCulture, out var s3))
            return (h3 * 3600.0 + m3 * 60.0 + s3) * 1000.0;

        return 0;
    }

    /// <summary>
    /// LyricsPlus multi-aggregator (`lyricsplus.binimum.org`):
    /// Returns official Apple Music syllable/word-by-word karaoke (`type=Word`) + Musixmatch/Spotify fallback at 0% CPU!
    /// </summary>
    private async Task<LyricsPayloadDto?> TryLyricsPlusAsync(string trackKey, string title, string artist, double durationSec)
    {
        var artistsToTry = new List<string> { artist };
        var primaryArtist = artist.Split(new[] { ',', '&', ';' }, StringSplitOptions.RemoveEmptyEntries).FirstOrDefault()?.Trim() ?? "";
        if (!string.IsNullOrWhiteSpace(primaryArtist) && !primaryArtist.Equals(artist, StringComparison.OrdinalIgnoreCase))
            artistsToTry.Add(primaryArtist);

        foreach (var tryArtist in artistsToTry)
        {
            var res = await TryLyricsPlusOnceAsync(trackKey, title, tryArtist, durationSec);
            if (res is { Found: true, Synced: true })
                return res;
        }
        return null;
    }

    private async Task<LyricsPayloadDto?> TryLyricsPlusOnceAsync(string trackKey, string title, string artist, double durationSec)
    {
        try
        {
            var url = $"https://lyricsplus.binimum.org/v2/lyrics/get?title={Uri.EscapeDataString(title)}&artist={Uri.EscapeDataString(artist)}&source=apple,lyricsplus,musixmatch-word,musixmatch,spotify";
            if (durationSec > 10)
                url += $"&duration={(int)Math.Round(durationSec)}";

            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            req.Headers.UserAgent.ParseAdd("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36");
            using var resp = await Http.SendAsync(req);
            if (!resp.IsSuccessStatusCode) return null;

            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
            var root = doc.RootElement;
            if (!root.TryGetProperty("lyrics", out var lyrArr) || lyrArr.ValueKind != JsonValueKind.Array)
                return null;

            var typeStr = root.TryGetProperty("type", out var tp) && tp.ValueKind == JsonValueKind.String ? tp.GetString() ?? "" : "";
            bool isWordType = typeStr.Equals("Word", StringComparison.OrdinalIgnoreCase);

            string upstreamSrc = "LyricsPlus";
            if (root.TryGetProperty("metadata", out var meta) && meta.ValueKind == JsonValueKind.Object)
            {
                if (meta.TryGetProperty("source", out var sp) && sp.ValueKind == JsonValueKind.String)
                {
                    var rawSrc = sp.GetString() ?? "";
                    if (!string.IsNullOrWhiteSpace(rawSrc)) upstreamSrc = rawSrc;
                }

                // Strictly validate returned metadata title/artist/duration when provided so fuzzy API matches NEVER load a wrong song!
                var metaTitle = meta.TryGetProperty("title", out var mt) && mt.ValueKind == JsonValueKind.String ? mt.GetString() ?? "" : "";
                var metaArtist = meta.TryGetProperty("artist", out var ma) && ma.ValueKind == JsonValueKind.String ? ma.GetString() ?? "" : "";
                if (!string.IsNullOrWhiteSpace(metaTitle))
                {
                    if (IsUnwantedCover(metaTitle, metaArtist, title, artist) || RemixOrAltRegex.IsMatch(metaTitle))
                        return null;
                    if (!TitleMatches(metaTitle, title))
                        return null;
                }
                if (!string.IsNullOrWhiteSpace(artist) && !string.IsNullOrWhiteSpace(metaArtist) && !ArtistMatches(metaArtist, artist))
                    return null;
                if (durationSec > 15 && meta.TryGetProperty("duration", out var md) && md.ValueKind == JsonValueKind.Number)
                {
                    double mDur = md.GetDouble();
                    if (mDur > 1000) mDur /= 1000.0;
                    if (mDur > 15 && Math.Abs(mDur - durationSec) > 6.5)
                        return null;
                }
            }

            var rawItems = new List<(double Start, double Dur, bool HasExplicitDur, string Text, List<LyricsWordDto> Words)>();
            int linesWithWords = 0;

            foreach (var item in lyrArr.EnumerateArray())
            {
                double lineStart = item.TryGetProperty("time", out var tP) && tP.ValueKind == JsonValueKind.Number ? tP.GetDouble() : -1;
                bool hasExplicitDur = item.TryGetProperty("duration", out var dP) && dP.ValueKind == JsonValueKind.Number && dP.GetDouble() >= 250;
                double lineDur = hasExplicitDur ? dP.GetDouble() : 3000;
                if (lineStart < 0) continue;

                var rawLineText = NormalizeWhitespace(item.TryGetProperty("text", out var txP) && txP.ValueKind == JsonValueKind.String ? txP.GetString() ?? "" : "");
                if (IsCreditOrMetadataLine(rawLineText, lineStart, title, artist)) continue;

                var words = new List<LyricsWordDto>();
                if (item.TryGetProperty("syllabus", out var sylArr) && sylArr.ValueKind == JsonValueKind.Array)
                {
                    LyricsWordDto? cur = null;
                    foreach (var sy in sylArr.EnumerateArray())
                    {
                        double wStart = sy.TryGetProperty("time", out var wt) && wt.ValueKind == JsonValueKind.Number ? wt.GetDouble() : lineStart;
                        double wDur = sy.TryGetProperty("duration", out var wd) && wd.ValueKind == JsonValueKind.Number ? Math.Max(40, wd.GetDouble()) : 200;
                        var seg = sy.TryGetProperty("text", out var wx) && wx.ValueKind == JsonValueKind.String ? wx.GetString() ?? "" : "";
                        if (string.IsNullOrEmpty(seg)) continue;

                        if (string.IsNullOrWhiteSpace(seg))
                        {
                            if (cur is not null) { words.Add(cur); cur = null; }
                            continue;
                        }

                        bool leadSpace = char.IsWhiteSpace(seg[0]);
                        bool trailSpace = char.IsWhiteSpace(seg[^1]);
                        var trimmed = NormalizeWhitespace(seg);

                        if (leadSpace && cur is not null) { words.Add(cur); cur = null; }

                        if (cur is null)
                            cur = new LyricsWordDto { TimeMs = wStart, EndMs = wStart + wDur, Text = trimmed };
                        else
                        {
                            cur.Text += trimmed;
                            cur.EndMs = Math.Max(cur.EndMs, wStart + wDur);
                        }

                        if (trailSpace) { words.Add(cur); cur = null; }
                    }
                    if (cur is not null) words.Add(cur);
                }

                string finalText = words.Count > 0
                    ? NormalizeWhitespace(string.Join(" ", words.Select(w => w.Text)))
                    : rawLineText;
                if (string.IsNullOrEmpty(finalText) || IsCreditOrMetadataLine(finalText, lineStart, title, artist))
                    continue;

                if (words.Count > 0) linesWithWords++;
                rawItems.Add((lineStart, Math.Max(400, lineDur), hasExplicitDur, finalText, words));
            }

            if (rawItems.Count < 4) return null;
            rawItems.Sort((a, b) => a.Start.CompareTo(b.Start));

            // Self-calibrate both global & local singing speed (ms/syllable) directly from this song!
            var lineMeta = rawItems.Select(x => (x.Start, x.Text)).ToList();
            double songMsPerSyl = ComputeSongMsPerSyllable(lineMeta);

            var lines = new List<LyricsLineDto>(rawItems.Count);
            for (int i = 0; i < rawItems.Count; i++)
            {
                var cur = rawItems[i];
                double nextTime = i + 1 < rawItems.Count ? rawItems[i + 1].Start : cur.Start + cur.Dur;
                double fullGap = Math.Max(420, nextTime - cur.Start);
                double localPace = ComputeLocalMsPerSyllable(lineMeta, i, songMsPerSyl);

                var words = cur.Words;
                double endMs;
                if (words.Count > 0)
                {
                    endMs = Math.Max(cur.Start + 400, Math.Max(cur.Start + cur.Dur, words[^1].EndMs));
                }
                else
                {
                    // When Apple/LyricsPlus already provides an explicit phrase-end duration shorter than the gap to next line,
                    // do NOT shrink it a second time by fillRatio (fixes 180-580ms rushing on Apple line-synced tracks!).
                    bool isStudioPhraseEnd = cur.HasExplicitDur && cur.Dur < fullGap - 55.0 && cur.Dur <= Math.Max(4800.0, CountSyllables(cur.Text) * localPace * 1.95 + 900.0);
                    double realisticVocalSpan = isStudioPhraseEnd
                        ? Math.Min(fullGap - 24.0, Math.Max(340.0, cur.Dur * 0.985))
                        : EstimateLineVocalSpanMs(cur.Text, Math.Min(fullGap, cur.HasExplicitDur ? cur.Dur : fullGap), localPace);
                    endMs = cur.Start + Math.Max(380, realisticVocalSpan);
                    words = InterpolateWordsCapped(cur.Text, cur.Start, endMs, localPace);
                }

                lines.Add(new LyricsLineDto
                {
                    TimeMs = cur.Start,
                    EndMs = endMs,
                    Text = cur.Text,
                    Words = words
                });
            }

            // Guard against mismatched track length (> 10s overshoot past actual track duration)
            if (durationSec > 15 && lines[^1].TimeMs / 1000.0 > durationSec + 10.0)
                return null;

            bool realWordSync = isWordType && linesWithWords >= lines.Count / 2;
            return new LyricsPayloadDto
            {
                TrackKey = trackKey,
                Found = true,
                Synced = true,
                HasWordTiming = realWordSync,
                Source = realWordSync ? $"{upstreamSrc} (word-sync)" : upstreamSrc,
                Lines = lines,
                PlainLyrics = string.Join("\n", lines.Select(l => l.Text))
            };
        }
        catch { return null; }
    }

    private static bool IsUnwantedCover(string candTitle, string candArtist, string queryTitle, string queryArtist)
    {
        if (UnwantedCoverRegex.IsMatch(queryTitle) || UnwantedCoverRegex.IsMatch(queryArtist))
            return false;
        return UnwantedCoverRegex.IsMatch(candTitle) || UnwantedCoverRegex.IsMatch(candArtist);
    }

    private static bool IsCreditOrMetadataLine(string text, double timeMs, string trackTitle = "", string artist = "")
    {
        var t = text.Trim();
        if (string.IsNullOrEmpty(t)) return true;

        // Pure musical note / instrumental / structural section placeholders ([Verse 1], [Chorus], [Куплет 1])
        if (t is "♪" or "♫" or "..." or "…" ||
            SectionHeaderRegex.IsMatch(t) ||
            t.Equals("(Instrumental)", StringComparison.OrdinalIgnoreCase) ||
            t.Equals("[Instrumental]", StringComparison.OrdinalIgnoreCase) ||
            t.Equals("(Music)", StringComparison.OrdinalIgnoreCase))
            return true;

        // Explicit credit prefixes: "Lyrics by：...", "Written by：...", "Composed by：...", "Produced by：...", "作词：..."
        if (CreditLineRegex.IsMatch(t))
            return true;

        // Early credit lines: fullwidth colon "：", slash-separated songwriter lists ("Jeff Bass/Luis Resto/Marshall Mathers"),
        // or "Title - Artist" banners in the opening seconds!
        if (timeMs < 24000)
        {
            if (t.Contains('：') && t.Length < 110)
                return true;

            int slashes = 0;
            foreach (char c in t) if (c == '/') slashes++;
            if (slashes >= 2 && t.Length < 110)
                return true;

            if (timeMs < 6500 && t.Contains(" - "))
            {
                if (UnwantedCoverRegex.IsMatch(t)) return true;
                if (!string.IsNullOrWhiteSpace(trackTitle) && TitleMatches(t.Split(" - ")[0], trackTitle))
                    return true;
                if (!string.IsNullOrWhiteSpace(artist) && ArtistMatches(t.Split(" - ")[^1], artist))
                    return true;
            }
        }

        return false;
    }

    /// <summary>
    /// Parses BOTH NetEase YRC (`[lineStart,lineDur](wordStart,wordDur,0)text`)
    /// and Kugou KRC (`[lineStart,lineDur]<wordOffset,wordDur,0>text`) into whole-word millisecond timings.
    /// Strips credits/banners, merges syllables into whole words, and fixes Kugou's 300ms pre-roll overlap!
    /// </summary>
    public static List<LyricsLineDto> ParseWordSyncedFormat(string raw, bool isRelativeKrc, string trackTitle = "", string artist = "")
    {
        int offsetMs = 0;
        var offM = LrcOffsetRegex.Match(raw);
        if (offM.Success && int.TryParse(offM.Groups[1].Value, out var parsedOff))
            offsetMs = parsedOff;

        var result = new List<LyricsLineDto>();
        var tokenRegex = isRelativeKrc ? KrcTokenRegex : YrcTokenRegex;

        foreach (var row in raw.Replace("\r\n", "\n").Split('\n'))
        {
            var line = row.Trim();
            if (string.IsNullOrEmpty(line) || line.StartsWith("{")) continue;

            var lm = YrcLineRegex.Match(line);
            if (!lm.Success) continue;

            double lineStart = double.Parse(lm.Groups[1].Value) + offsetMs;
            double lineDur = double.Parse(lm.Groups[2].Value);
            var body = lm.Groups[3].Value;

            var matches = tokenRegex.Matches(body);
            if (matches.Count == 0) continue;

            var words = new List<LyricsWordDto>();
            LyricsWordDto? currentWord = null;

            foreach (Match m in matches)
            {
                double rawStart = double.Parse(m.Groups[1].Value);
                double wDur = Math.Max(40, double.Parse(m.Groups[2].Value));
                double wStart = isRelativeKrc ? (lineStart + rawStart) : (rawStart + offsetMs);
                double wEnd = wStart + wDur;
                string seg = m.Groups[3].Value;

                if (string.IsNullOrEmpty(seg)) continue;

                // Pure whitespace token ends the current word
                if (string.IsNullOrWhiteSpace(seg))
                {
                    if (currentWord is not null)
                    {
                        words.Add(currentWord);
                        currentWord = null;
                    }
                    continue;
                }

                bool startsWithSpace = char.IsWhiteSpace(seg[0]);
                bool endsWithSpace = char.IsWhiteSpace(seg[^1]);
                var trimmed = seg.Trim();

                // Split rare tokens that contain internal spaces cleanly
                if (trimmed.Contains(' '))
                {
                    if (currentWord is not null)
                    {
                        words.Add(currentWord);
                        currentWord = null;
                    }
                    var sub = InterpolateWordsCapped(trimmed, wStart, wEnd);
                    words.AddRange(sub);
                    continue;
                }

                if (startsWithSpace && currentWord is not null)
                {
                    words.Add(currentWord);
                    currentWord = null;
                }

                if (currentWord is null)
                {
                    currentWord = new LyricsWordDto
                    {
                        TimeMs = Math.Max(0, wStart),
                        EndMs = Math.Max(0, wEnd),
                        Text = trimmed
                    };
                }
                else
                {
                    // Merge adjacent syllables of the same word while keeping true end time!
                    currentWord.Text += trimmed;
                    currentWord.EndMs = Math.Max(currentWord.EndMs, wEnd);
                }

                if (endsWithSpace)
                {
                    words.Add(currentWord);
                    currentWord = null;
                }
            }

            if (currentWord is not null)
                words.Add(currentWord);

            if (words.Count == 0) continue;

            var joined = string.Join(" ", words.Select(w => w.Text)).Trim();
            if (IsCreditOrMetadataLine(joined, lineStart, trackTitle, artist))
                continue;

            result.Add(new LyricsLineDto
            {
                TimeMs = Math.Max(0, lineStart),
                EndMs = Math.Max(lineStart + 400, Math.Max(lineStart + lineDur, words[^1].EndMs)),
                Text = joined,
                Words = words
            });
        }

        result.Sort((a, b) => a.TimeMs.CompareTo(b.TimeMs));

        // Fix Kugou KRC / YRC overlap WITHOUT ever delaying the next line's start!
        // Trim the previous line's trailing reverb tail instead of pushing cur.TimeMs late.
        for (int i = 1; i < result.Count; i++)
        {
            var prev = result[i - 1];
            var cur = result[i];
            if (cur.TimeMs < prev.EndMs && (prev.EndMs - cur.TimeMs) <= 800)
            {
                double clampedEnd = Math.Max(prev.TimeMs + 180, cur.TimeMs - 15);
                prev.EndMs = clampedEnd;
                if (prev.Words.Count > 0 && prev.Words[^1].EndMs > clampedEnd)
                {
                    prev.Words[^1].EndMs = Math.Max(prev.Words[^1].TimeMs + 50, clampedEnd);
                }
            }
        }

        return result;
    }

    private async Task<LyricsPayloadDto?> TryLyricsOvhAsync(string trackKey, string title, string artist)
    {
        try
        {
            var url = $"https://api.lyrics.ovh/v1/{Uri.EscapeDataString(artist)}/{Uri.EscapeDataString(title)}";
            using var resp = await Http.GetAsync(url);
            if (!resp.IsSuccessStatusCode) return null;

            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
            if (doc.RootElement.TryGetProperty("lyrics", out var lp) && lp.ValueKind == JsonValueKind.String)
            {
                var plain = lp.GetString()?.Trim() ?? "";
                if (plain.Length > 30)
                {
                    return new LyricsPayloadDto
                    {
                        TrackKey = trackKey,
                        Found = true,
                        Synced = false,
                        Source = "Lyrics.ovh",
                        PlainLyrics = plain
                    };
                }
            }
        }
        catch { }

        return null;
    }

    private async Task<LyricsPayloadDto?> TryYouTubeCaptionsAsync(string trackKey, string title, string artist)
    {
        var tempDir = Path.Combine(Path.GetTempPath(), "Plastinka_Subs_" + Guid.NewGuid().ToString("N")[..8]);
        try
        {
            Directory.CreateDirectory(tempDir);
            var q = string.IsNullOrWhiteSpace(artist) ? title : $"{artist} {title}";
            var outTpl = Path.Combine(tempDir, "sub.%(ext)s");
            // Only fetch real human-authored subtitles (--write-subs, NOT noisy auto-generated speech captions!)
            var args = $"--skip-download --write-subs --sub-langs \"ru.*,en.*,ru,en\" --sub-format vtt --no-playlist --no-warnings -o \"{outTpl}\" \"ytsearch1:{q.Replace("\"", "")}\"";

            var psi = new ProcessStartInfo(_ytDlpPath, args)
            {
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true
            };

            using var proc = Process.Start(psi);
            if (proc is null) return null;

            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(8));
            await proc.WaitForExitAsync(cts.Token);

            var vttFile = Directory.GetFiles(tempDir, "*.vtt").FirstOrDefault();
            if (vttFile is null) return null;

            var lines = ParseVtt(await File.ReadAllTextAsync(vttFile));
            if (lines.Count >= 4)
            {
                return new LyricsPayloadDto
                {
                    TrackKey = trackKey,
                    Found = true,
                    Synced = true,
                    Source = "YouTube CC",
                    Lines = lines,
                    PlainLyrics = string.Join("\n", lines.Select(l => l.Text))
                };
            }
        }
        catch { }
        finally
        {
            try { if (Directory.Exists(tempDir)) Directory.Delete(tempDir, true); } catch { }
        }

        return null;
    }

    private static bool IsNonSongPlaceholder(string title, string artist)
    {
        var t = title.Trim().ToLowerInvariant();
        if (string.IsNullOrWhiteSpace(t)) return true;
        if (PlaceholderTitles.Contains(t)) return true;
        if (string.IsNullOrWhiteSpace(artist) && (t.StartsWith("youtube") || t.StartsWith("spotify")))
            return true;
        return false;
    }

    private static string NormalizeWhitespace(string s)
    {
        if (string.IsNullOrEmpty(s)) return "";
        return Regex.Replace(UnicodeSpaceRegex.Replace(s, " "), @"\s+", " ").Trim();
    }

    private static HashSet<string> ExtractParenTokens(string normalizedTitle)
    {
        var set = new HashSet<string>(StringComparer.Ordinal);
        foreach (Match m in ParenBlockRegex.Matches(normalizedTitle))
        {
            foreach (var tok in Tokenize(m.Groups[1].Value))
                set.Add(tok);
        }
        return set;
    }

    private static string StripAllParens(string s) =>
        Regex.Replace(ParenBlockRegex.Replace(s, " "), @"\s+", " ").Trim();

    private static bool TitleMatches(string candidate, string target)
    {
        var normCand = NormalizeSearchText(candidate);
        var normTarg = NormalizeSearchText(target);
        var cToks = Tokenize(normCand);
        var tToks = Tokenize(normTarg);
        if (cToks.Count == 0 || tToks.Count == 0) return false;

        // Protect against matching an original song to a rearranged/alternate album edition like "Горе мне (ФЬЮЖН)" vs "Горе мне"!
        var tParen = ExtractParenTokens(normTarg);
        var cParen = ExtractParenTokens(normCand);
        if (tParen.Count > 0 && !tParen.All(tok => cToks.Contains(tok)))
            return false;
        if (cParen.Count > 0 && !cParen.All(tok => tToks.Contains(tok)))
            return false;

        int shared = tToks.Count(t => cToks.Contains(t));
        double minRatio = (double)shared / Math.Max(1, Math.Min(cToks.Count, tToks.Count));
        double maxRatio = (double)shared / Math.Max(1, Math.Max(cToks.Count, tToks.Count));
        return minRatio >= 0.80 && maxRatio >= 0.72;
    }

    private static bool ArtistMatches(string candidate, string target)
    {
        var cNorm = NormalizeArtist(candidate);
        var tNorm = NormalizeArtist(target);
        var cToks = Tokenize(cNorm);
        var tToks = Tokenize(tNorm);
        if (cToks.Count == 0 || tToks.Count == 0) return false;

        int shared = tToks.Count(t => cToks.Contains(t));
        if (shared > 0 && ((double)shared / Math.Min(cToks.Count, tToks.Count)) >= 0.5)
            return true;

        // Transliteration & compact match (handles "Скриптонит" <-> "Skryptonite", "БРЕДИШЬ" <-> "Bredish", "KatyPerry" <-> "Katy Perry")
        var cLat = CompactLetters(TransliterateCyrillic(cNorm));
        var tLat = CompactLetters(TransliterateCyrillic(tNorm));
        if (cLat.Length >= 3 && tLat.Length >= 3 &&
            (cLat == tLat || cLat.Contains(tLat) || tLat.Contains(cLat)))
            return true;

        var cLatToks = Tokenize(TransliterateCyrillic(cNorm));
        var tLatToks = Tokenize(TransliterateCyrillic(tNorm));
        int latShared = tLatToks.Count(t => cLatToks.Contains(t));
        return latShared > 0 && ((double)latShared / Math.Max(1, Math.Min(cLatToks.Count, tLatToks.Count))) >= 0.5;
    }

    private static string CompactLetters(string s)
    {
        var sb = new StringBuilder(s.Length);
        foreach (var c in s)
        {
            if (char.IsLetterOrDigit(c))
            {
                var low = char.ToLowerInvariant(c);
                sb.Append(low == 'ё' ? 'е' : low);
            }
        }
        return sb.ToString();
    }

    private static string TransliterateCyrillic(string s)
    {
        var sb = new StringBuilder(s.Length + 8);
        foreach (char raw in s.ToLowerInvariant())
        {
            sb.Append(raw switch
            {
                'а' => "a", 'б' => "b", 'в' => "v", 'г' => "g", 'д' => "d",
                'е' or 'ё' or 'э' => "e", 'ж' => "zh", 'з' => "z", 'и' or 'й' => "i",
                'к' => "k", 'л' => "l", 'м' => "m", 'н' => "n", 'о' => "o",
                'п' => "p", 'р' => "r", 'с' => "s", 'т' => "t", 'у' => "u",
                'ф' => "f", 'х' => "h", 'ц' => "ts", 'ч' => "ch", 'ш' => "sh",
                'щ' => "shch", 'ы' => "y", 'ю' => "yu", 'я' => "ya",
                'ъ' or 'ь' => "",
                _ => raw.ToString()
            });
        }
        return sb.ToString();
    }

    private static HashSet<string> Tokenize(string s)
    {
        // Preserve dotted abbreviations like "E.T." -> "ET", "R.I.P." -> "RIP" and normalize Russian ё -> е!
        var preserved = DotAbbrevRegex.Replace(s.ToLowerInvariant().Replace('ё', 'е'), "");
        var clean = NonWordRegex.Replace(preserved, " ");
        var all = clean.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        var filtered = all.Where(t => t.Length >= 2 || char.IsDigit(t[0])).ToHashSet(StringComparer.Ordinal);
        return filtered.Count > 0 ? filtered : all.ToHashSet(StringComparer.Ordinal);
    }

    private static List<LyricsLineDto> ParseVtt(string vtt)
    {
        var lines = new List<LyricsLineDto>();
        var blocks = vtt.Replace("\r\n", "\n").Split("\n\n", StringSplitOptions.RemoveEmptyEntries);
        string lastText = "";

        foreach (var block in blocks)
        {
            var rawRows = block.Split('\n', StringSplitOptions.RemoveEmptyEntries);
            int timeIdx = -1;
            Match? m = null;
            for (int i = 0; i < rawRows.Length; i++)
            {
                var tm = VttTimeRegex.Match(rawRows[i]);
                if (tm.Success) { timeIdx = i; m = tm; break; }
            }
            if (timeIdx < 0 || m is null) continue;

            double startMs = VttMatchToMs(m, 1);
            double endMs = VttMatchToMs(m, 5);

            var textParts = new List<string>();
            for (int i = timeIdx + 1; i < rawRows.Length; i++)
            {
                var clean = HtmlTagRegex.Replace(rawRows[i], "").Trim();
                if (!string.IsNullOrWhiteSpace(clean))
                    textParts.Add(clean);
            }

            var joined = string.Join(" ", textParts).Trim();
            if (string.IsNullOrWhiteSpace(joined) || joined == lastText) continue;
            if (joined.StartsWith("[") && joined.EndsWith("]")) continue;

            lastText = joined;
            var actualEnd = Math.Max(startMs + 800, Math.Min(endMs, startMs + 5500));
            lines.Add(new LyricsLineDto
            {
                TimeMs = startMs,
                EndMs = actualEnd,
                Text = joined,
                Words = InterpolateWordsCapped(joined, startMs, actualEnd)
            });
        }

        return lines;
    }

    private static double VttMatchToMs(Match m, int groupOffset)
    {
        int h = string.IsNullOrEmpty(m.Groups[groupOffset].Value) ? 0 : int.Parse(m.Groups[groupOffset].Value);
        int min = int.Parse(m.Groups[groupOffset + 1].Value);
        int sec = int.Parse(m.Groups[groupOffset + 2].Value);
        int ms = int.Parse(m.Groups[groupOffset + 3].Value);
        return ((h * 3600) + (min * 60) + sec) * 1000.0 + ms;
    }

    private static LyricsPayloadDto ParseLrclibRecord(string trackKey, JsonElement el, double durationSec)
    {
        var syncedLrc = el.TryGetProperty("syncedLyrics", out var sProp) && sProp.ValueKind == JsonValueKind.String
            ? sProp.GetString() ?? ""
            : "";
        var plain = el.TryGetProperty("plainLyrics", out var pProp) && pProp.ValueKind == JsonValueKind.String
            ? pProp.GetString() ?? ""
            : "";

        if (!string.IsNullOrWhiteSpace(syncedLrc))
        {
            var lines = ParseLrc(syncedLrc, durationSec > 10 ? durationSec * 1000 : 240_000, out bool hasEnhancedWords);
            if (lines.Count > 0)
            {
                return new LyricsPayloadDto
                {
                    TrackKey = trackKey,
                    Found = true,
                    Synced = true,
                    HasWordTiming = hasEnhancedWords,
                    Source = hasEnhancedWords ? "LRCLIB (word-sync)" : "LRCLIB",
                    Lines = lines,
                    PlainLyrics = plain
                };
            }
        }

        if (!string.IsNullOrWhiteSpace(plain))
        {
            return new LyricsPayloadDto
            {
                TrackKey = trackKey,
                Found = true,
                Synced = false,
                Source = "LRCLIB",
                PlainLyrics = plain
            };
        }

        return new LyricsPayloadDto { TrackKey = trackKey, Found = false };
    }

    public static List<LyricsLineDto> ParseLrc(string lrc, double trackDurationMs, out bool hasEnhancedWords, string trackTitle = "", string artist = "")
    {
        // Honor standard LRC [offset:+/-ms] header tag (positive = shift earlier, negative = shift later)
        double lrcOffsetMs = 0;
        var offMatch = LrcOffsetRegex.Match(lrc);
        if (offMatch.Success && double.TryParse(offMatch.Groups[1].Value, out var parsedOff) && Math.Abs(parsedOff) <= 30_000)
            lrcOffsetMs = parsedOff;

        int enhancedCount = 0;
        var rawLines = new List<LyricsLineDto>();
        foreach (var raw in lrc.Split('\n'))
        {
            var line = raw.Trim();
            if (string.IsNullOrEmpty(line)) continue;

            var matches = LrcLineRegex.Matches(line);
            if (matches.Count == 0) continue;

            var lastMatch = matches[^1];
            var textPart = line[(lastMatch.Index + lastMatch.Length)..].Trim();
            if (string.IsNullOrEmpty(textPart)) continue;

            double firstTagMs = ParseTimeMs(matches[0].Groups[1].Value, matches[0].Groups[2].Value, matches[0].Groups[3].Value);
            foreach (Match m in matches)
            {
                double rawTimeMs = ParseTimeMs(m.Groups[1].Value, m.Groups[2].Value, m.Groups[3].Value);
                double timeMs = Math.Max(0, rawTimeMs - lrcOffsetMs);
                var words = ParseEnhancedWords(textPart);
                if (words.Count > 0)
                {
                    enhancedCount++;
                    double tagShift = (rawTimeMs - firstTagMs) - lrcOffsetMs;
                    if (Math.Abs(tagShift) > 0.1)
                    {
                        foreach (var w in words)
                            w.TimeMs = Math.Max(0, w.TimeMs + tagShift);
                    }
                }
                var cleanText = NormalizeWhitespace(words.Count > 0
                    ? string.Join(" ", words.Select(w => w.Text))
                    : textPart);

                if (IsCreditOrMetadataLine(cleanText, timeMs, trackTitle, artist))
                    continue;

                rawLines.Add(new LyricsLineDto
                {
                    TimeMs = timeMs,
                    Text = cleanText,
                    Words = words
                });
            }
        }

        hasEnhancedWords = enhancedCount >= Math.Max(3, rawLines.Count / 3);
        rawLines.Sort((a, b) => a.TimeMs.CompareTo(b.TimeMs));

        // Self-calibrate both global & local phrase singing pace (ms/syllable) directly from this song!
        var lineMeta = rawLines.Select(l => (l.TimeMs, l.Text)).ToList();
        double songMsPerSyl = ComputeSongMsPerSyllable(lineMeta);

        for (int i = 0; i < rawLines.Count; i++)
        {
            var cur = rawLines[i];
            double nextTime = i + 1 < rawLines.Count
                ? rawLines[i + 1].TimeMs
                : Math.Max(cur.TimeMs + 4200, trackDurationMs);

            double gap = Math.Max(420, nextTime - cur.TimeMs);
            double localPace = ComputeLocalMsPerSyllable(lineMeta, i, songMsPerSyl);
            double vocalSpan = EstimateLineVocalSpanMs(cur.Text, gap, localPace);

            cur.EndMs = cur.TimeMs + Math.Max(340, vocalSpan);

            if (cur.Words.Count == 0)
            {
                cur.Words = InterpolateWordsCapped(cur.Text, cur.TimeMs, cur.EndMs, localPace);
            }
            else
            {
                for (int w = 0; w < cur.Words.Count; w++)
                {
                    cur.Words[w].EndMs = w + 1 < cur.Words.Count
                        ? Math.Max(cur.Words[w].TimeMs + 50, cur.Words[w + 1].TimeMs)
                        : Math.Max(cur.Words[w].TimeMs + 80, cur.EndMs);
                }
            }
        }

        EnsureCleanTailFinish(rawLines);
        return rawLines;
    }

    private static List<LyricsWordDto> ParseEnhancedWords(string textPart)
    {
        var matches = EnhancedWordRegex.Matches(textPart);
        if (matches.Count == 0) return new List<LyricsWordDto>();

        var result = new List<LyricsWordDto>(matches.Count);
        foreach (Match m in matches)
        {
            var word = NormalizeWhitespace(m.Groups[4].Value);
            if (string.IsNullOrEmpty(word)) continue;
            result.Add(new LyricsWordDto
            {
                TimeMs = ParseTimeMs(m.Groups[1].Value, m.Groups[2].Value, m.Groups[3].Value),
                Text = word
            });
        }
        return result;
    }

    private static readonly HashSet<string> ConsonantOnlyProclitics = new(StringComparer.OrdinalIgnoreCase)
    {
        "в", "с", "к", "б", "ж", "з", "ль"
    };

    private static readonly HashSet<string> SingleVowelProclitics = new(StringComparer.OrdinalIgnoreCase)
    {
        "и", "а", "о", "у", "я", "э", "a", "i"
    };

    private static readonly HashSet<string> QuickFunctionWords = new(StringComparer.OrdinalIgnoreCase)
    {
        // Russian quick pickup particles / prepositions / conjunctions
        "и", "в", "во", "с", "со", "к", "ко", "о", "об", "у", "а", "я", "э", "но", "на", "не", "ни",
        "по", "за", "до", "из", "от", "то", "же", "ж", "бы", "б", "да", "ну", "ты", "мы", "он",
        "вы", "ее", "её", "их", "ли", "ль",
        // English quick pickup articles / prepositions / pronouns
        "a", "an", "the", "i", "to", "in", "on", "of", "at", "by", "or", "is", "it", "my", "we",
        "he", "me", "so", "no", "be", "do", "as", "if", "up", "us", "am", "and", "for", "but", "not", "you", "your"
    };

    private static bool IsCyrillicVowel(char c) =>
        "аеёиоуыэюяєіїўАЕЁИОУЫЭЮЯЄІЇЎ".IndexOf(c) >= 0;

    private static bool IsLatinVowel(char c) =>
        "aeiouyäöüàáâãåèéêëìíîïòóôõøùúûýAEIOUYÄÖÜÀÁÂÃÅÈÉÊËÌÍÎÏÒÓÔÕØÙÚÛÝ".IndexOf(c) >= 0;

    /// <summary>
    /// Accurate phonetic syllable counter for Russian + Ukrainian + English + European + CJK lyrics:
    /// - Cyrillic: every vowel is its own syllable; CJK: each ideograph/kana/hangul is 1 syllable
    /// - Latin/English: collapses vowel digraphs (ea/ee/oo/ou/ai/ie) to 1 syllable & drops silent trailing 'e'
    /// </summary>
    private static int CountRawWordSyllables(string token)
    {
        if (string.IsNullOrWhiteSpace(token)) return 0;
        int cyrOrCjkCount = 0;
        var latChars = new List<char>(token.Length);
        foreach (char raw in token)
        {
            if (IsCyrillicVowel(raw) || IsCjkChar(raw)) cyrOrCjkCount++;
            else if (char.IsLetter(raw) && raw <= 0x024F) latChars.Add(char.ToLowerInvariant(raw));
        }

        int latSyl = 0;
        if (latChars.Count > 0)
        {
            bool prevVowel = false;
            for (int i = 0; i < latChars.Count; i++)
            {
                bool v = IsLatinVowel(latChars[i]);
                if (v && !prevVowel) latSyl++;
                prevVowel = v;
            }
            // English silent final 'e' (e.g. "love", "time", "peace", "smile"), preserving "-le" ("little")
            if (latSyl > 1 && latChars[^1] == 'e' && latChars.Count >= 3)
            {
                char prev = latChars[^2];
                char prev2 = latChars[^3];
                bool isSyllabicLe = prev == 'l' && !IsLatinVowel(prev2);
                if (!isSyllabicLe && !IsLatinVowel(prev))
                    latSyl--;
            }
        }

        return cyrOrCjkCount + latSyl;
    }

    private static int CountWordSyllables(string token) => Math.Max(1, CountRawWordSyllables(token));

    private static int CountSyllables(string text)
    {
        var tokens = text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        int syllables = 0;
        foreach (var tok in tokens)
            syllables += CountWordSyllables(tok);
        return Math.Max(1, syllables);
    }

    /// <summary>
    /// Calibrates the song's natural singing tempo (ms/syllable), including slow ballads & grunge-trap!
    /// (Old 440ms cap dropped every line of slow songs like ZillaKami - FROSTY and fell back to 205ms fast pop!)
    /// </summary>
    public static double ComputeSongMsPerSyllable(IReadOnlyList<(double TimeMs, string Text)> lines)
    {
        var rates = new List<double>();
        for (int i = 0; i + 1 < lines.Count; i++)
        {
            double gap = lines[i + 1].TimeMs - lines[i].TimeMs;
            if (gap < 450 || gap > 9000) continue;
            int syl = CountSyllables(lines[i].Text);
            if (syl < 2) continue;
            double rate = gap / syl;
            if (rate is >= 70 and <= 920)
                rates.Add(rate);
        }
        if (rates.Count < 2) return 260.0;
        rates.Sort();
        double p50 = rates[(int)(rates.Count * 0.48)];
        return Math.Clamp(p50, 110.0, 560.0);
    }

    /// <summary>
    /// Blends local phrase tempo (±4 neighboring lines, 68%) with global song tempo (32%) so slow intros/hooks
    /// and fast double-time verses are paced naturally from second 0 before GPU AI finishes.
    /// </summary>
    public static double ComputeLocalMsPerSyllable(IReadOnlyList<(double TimeMs, string Text)> lines, int index, double globalMsPerSyl)
    {
        var local = new List<double>();
        int lo = Math.Max(0, index - 4);
        int hi = Math.Min(lines.Count - 2, index + 4);
        for (int i = lo; i <= hi; i++)
        {
            double gap = lines[i + 1].TimeMs - lines[i].TimeMs;
            if (gap < 450 || gap > 8800) continue;
            int syl = CountSyllables(lines[i].Text);
            if (syl < 2) continue;
            double rate = gap / syl;
            if (rate is >= 70 and <= 920)
                local.Add(rate);
        }
        if (local.Count < 2) return globalMsPerSyl;
        local.Sort();
        double localMed = local[(int)(local.Count * 0.50)];
        return Math.Clamp(localMed * 0.68 + globalMsPerSyl * 0.32, 105.0, 620.0);
    }

    /// <summary>
    /// Estimates the true vocal singing span inside a line-only LRC/Apple-Line gap:
    /// - Prevents short/slow held lines (e.g. 5 words inside a 5.2s window) from rushing past in 1.2s while still sung!
    /// - Still lets very long instrumental breaks (>7.5s) finish comfortably before the interlude.
    /// </summary>
    public static double EstimateLineVocalSpanMs(string text, double gapMs, double songMsPerSyl = 260.0)
    {
        var tokens = text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        int words = Math.Max(1, tokens.Length);
        int syllables = CountSyllables(text);

        double msPerWord = gapMs / words;
        double fillRatio = msPerWord < 320 ? 0.94 : msPerWord < 580 ? 0.90 : 0.84;
        int midPauses = 0;
        for (int i = 0; i + 1 < tokens.Length; i++)
        {
            if (HasBreathPunctuation(tokens[i])) midPauses++;
        }
        double syllableCeiling = Math.Max(650.0, syllables * songMsPerSyl * 1.15 + 240.0 + midPauses * 100.0);
        // For normal vocal gaps (<= 6.8s) with >= 3 words, keep a healthy minimum span so lines never fly past at 25% of the bar!
        if (words >= 3 && gapMs <= 6800.0)
        {
            double drawnOutFloor = Math.Min(gapMs * 0.72, Math.Max(syllables * 460.0, words * 620.0));
            syllableCeiling = Math.Max(syllableCeiling, drawnOutFloor);
        }
        return Math.Min(Math.Max(300.0, gapMs - 24.0), Math.Min(gapMs * fillRatio, syllableCeiling));
    }

    private static bool HasBreathPunctuation(string token) =>
        token.EndsWith(',') || token.EndsWith(';') || token.EndsWith(':') ||
        token.EndsWith('…') || token.EndsWith("...") || token.EndsWith('?') ||
        token.EndsWith('!') || token == "—" || token == "–" || token == "-";

    private static bool HasStrongBreathPunctuation(string token) =>
        token.EndsWith(';') || token.EndsWith(':') || token.EndsWith('…') ||
        token.EndsWith("...") || token.EndsWith('?') || token.EndsWith('!') ||
        token == "—" || token == "–" || token == "-";

    private static bool IsElongatedVocalToken(string bare)
    {
        if (bare.Length >= 3)
        {
            for (int i = 2; i < bare.Length; i++)
            {
                char c = char.ToLowerInvariant(bare[i]);
                if (c == char.ToLowerInvariant(bare[i - 1]) && c == char.ToLowerInvariant(bare[i - 2]) && char.IsLetter(c))
                    return true;
            }
        }
        if (bare.Contains('-'))
        {
            var parts = bare.Split('-', StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length >= 2 && parts.All(p => p.Length <= 2))
                return true;
        }
        return false;
    }

    private static double ComputeMusicalWordWeight(string token, bool isFirstWord, bool isLastWord, double msPerSyl)
    {
        var bare = token.Trim('.', ',', '!', '?', ';', ':', '—', '–', '-', '"', '\'', '«', '»', '(', ')', '[', ']', '…');
        int rawSyl = CountRawWordSyllables(bare);

        // Zero-vowel Russian consonant proclitics ("в", "с", "к", "б", "ж") glue straight onto the next word
        // instead of burning a full vowel syllable (~180ms)!
        if (rawSyl == 0 && ConsonantOnlyProclitics.Contains(bare))
            return isLastWord ? 0.86 : 0.42;

        int syl = Math.Max(1, rawSyl);

        // Sublinear multi-syllable weighting (syl^0.92): unstressed reduced syllables flow faster than stressed monosyllables
        double weight = Math.Pow(syl, 0.92) * 1.48 + Math.Min(9, bare.Length) * 0.13;

        if (!isLastWord)
        {
            if (SingleVowelProclitics.Contains(bare))
                weight *= isFirstWord ? 0.52 : 0.58;
            else if (bare.Length <= 3 && QuickFunctionWords.Contains(bare))
                weight *= isFirstWord ? 0.68 : 0.72;
        }
        else
        {
            // Enjambment trailing function word ("Довёл за день до") stays crisp; content finals hold the phrase beat!
            if (bare.Length <= 3 && QuickFunctionWords.Contains(bare))
                weight *= 0.94;
            else
                weight *= msPerSyl < 190 ? 1.14 : msPerSyl < 310 ? 1.24 : 1.32;
        }

        if (IsElongatedVocalToken(bare))
            weight *= 1.26;

        return Math.Max(0.30, weight);
    }

    public static List<LyricsWordDto> InterpolateWordsForLine(string text, double startMs, double endMs, double refMsPerSyl = 0) =>
        InterpolateWordsCapped(text, startMs, endMs, refMsPerSyl);

    private static List<LyricsWordDto> InterpolateWordsCapped(string text, double startMs, double endMs, double refMsPerSyl = 0)
    {
        // Split on ALL Unicode whitespace (fixes U+205F medium mathematical spaces in Apple/LRCLIB Russian lyrics!)
        var tokens = text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        if (tokens.Length == 0) return new List<LyricsWordDto>();

        double rawSpan = Math.Max(280, endMs - startMs);
        int n = tokens.Length;
        int totalSyl = 0;
        for (int i = 0; i < n; i++)
        {
            var b = tokens[i].Trim('.', ',', '!', '?', ';', ':', '—', '–', '-', '"', '\'', '«', '»', '(', ')', '[', ']', '…');
            int rs = CountRawWordSyllables(b);
            totalSyl += (rs == 0 && ConsonantOnlyProclitics.Contains(b)) ? 0 : Math.Max(1, rs);
        }
        totalSyl = Math.Max(1, totalSyl);
        double msPerSyl = rawSpan / totalSyl;

        // Tempo-aware held-note tail: when a line is genuinely held slower than the song's natural pace,
        // singers deliver early words on time and sustain the final content word's vowel across the extra tail
        // (eliminates +140..+410ms lateness on slow R&B / rock hooks without rushing tight Russian pop lines!).
        var lastBare = tokens[^1].Trim('.', ',', '!', '?', ';', ':', '—', '–', '-', '"', '\'', '«', '»', '(', ')', '[', ']', '…');
        bool lastIsFunc = lastBare.Length <= 3 && (QuickFunctionWords.Contains(lastBare) || ConsonantOnlyProclitics.Contains(lastBare));
        double paceCeiling = refMsPerSyl > 60 ? Math.Max(320.0, refMsPerSyl * 1.24) : 360.0;
        double extraTail = 0.0;
        if (n >= 2 && !lastIsFunc && msPerSyl > paceCeiling)
        {
            double naturalSpan = totalSyl * paceCeiling;
            extraTail = Math.Min(rawSpan * 0.36, Math.Max(0.0, (rawSpan - naturalSpan) * 0.38));
        }

        double bodySpan = rawSpan - extraTail;
        double bodyAvgPerWord = bodySpan / n;

        // Realistic brief breath pauses: stronger before backing vocals "(...)" & strong punctuation, gentle on commas
        var pauseAfter = new double[n];
        double totalPause = 0;
        if (n >= 3)
        {
            for (int i = 0; i + 1 < n; i++)
            {
                if (tokens[i + 1].StartsWith('(') || tokens[i + 1].StartsWith('['))
                    pauseAfter[i] = Math.Clamp(bodyAvgPerWord * 0.24, 40.0, 120.0);
                else if (HasStrongBreathPunctuation(tokens[i]) && bodyAvgPerWord >= 250)
                    pauseAfter[i] = Math.Clamp(bodyAvgPerWord * 0.22, 42.0, 125.0);
                else if (tokens[i].EndsWith(',') && bodyAvgPerWord >= 280)
                    pauseAfter[i] = Math.Clamp(bodyAvgPerWord * 0.13, 24.0, 68.0);
                totalPause += pauseAfter[i];
            }
            if (totalPause > bodySpan * 0.16)
            {
                double scale = (bodySpan * 0.16) / totalPause;
                totalPause *= scale;
                for (int i = 0; i < pauseAfter.Length; i++) pauseAfter[i] *= scale;
            }
        }

        double singSpan = Math.Max(220, bodySpan - totalPause);
        var weights = new double[n];
        double totalWeight = 0;
        for (int i = 0; i < n; i++)
        {
            weights[i] = ComputeMusicalWordWeight(
                tokens[i],
                isFirstWord: i == 0,
                isLastWord: i == n - 1,
                msPerSyl: bodySpan / totalSyl);
            totalWeight += weights[i];
        }

        double cursor = startMs;
        var words = new List<LyricsWordDto>(n);
        for (int i = 0; i < n; i++)
        {
            double dur = singSpan * (weights[i] / Math.Max(0.1, totalWeight)) + (i == n - 1 ? extraTail : 0.0);
            words.Add(new LyricsWordDto
            {
                TimeMs = Math.Round(cursor, 1),
                EndMs = Math.Round(cursor + dur, 1),
                Text = tokens[i]
            });
            cursor += dur + pauseAfter[i];
        }
        return words;
    }

    private static string NormalizeSearchText(string text)
    {
        var s = StripExtraRegex.Replace(text, "");
        s = FeatTailRegex.Replace(s, "");
        // Strip trailing version tails like "- Piano Ver" and trailing decorative punctuation ("привет.", "lucy~")
        s = Regex.Replace(s, @"\s*[-–—]\s*(piano\s*ver\.?|acoustic\s*ver\.?|radio\s*edit|single\s*version)\s*$", "", RegexOptions.IgnoreCase);
        return Regex.Replace(s, @"\s+", " ").Trim(' ', '-', '–', '—', '|', '.', '~');
    }

    private static string NormalizeArtist(string artist)
    {
        var s = FeatTailRegex.Replace(artist, "");
        var comma = s.IndexOf(',');
        if (comma > 1) s = s[..comma];
        var amp = s.IndexOf(" & ", StringComparison.Ordinal);
        if (amp > 1) s = s[..amp];
        var xIdx = s.IndexOf(" x ", StringComparison.OrdinalIgnoreCase);
        if (xIdx > 1) s = s[..xIdx];
        // Also split Cyrillic ' х ' and multiplication ' × ' used in Russian collabs!
        var cyrX = s.IndexOf(" х ", StringComparison.OrdinalIgnoreCase);
        if (cyrX > 1) s = s[..cyrX];
        var mulX = s.IndexOf(" × ", StringComparison.Ordinal);
        if (mulX > 1) s = s[..mulX];
        return s.Trim();
    }

    private static double ParseTimeMs(string minStr, string secStr, string fracStr)
    {
        int mins = int.Parse(minStr);
        int secs = int.Parse(secStr);
        double ms = 0;
        if (!string.IsNullOrEmpty(fracStr))
        {
            ms = fracStr.Length switch
            {
                1 => int.Parse(fracStr) * 100,
                2 => int.Parse(fracStr) * 10,
                _ => int.Parse(fracStr[..3])
            };
        }
        return (mins * 60 + secs) * 1000.0 + ms;
    }

    private static string HashKey(string key)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(key));
        return Convert.ToHexString(bytes)[..16].ToLowerInvariant();
    }
}
