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
/// LyricsService v3 — Rebuilt from scratch for rock-solid accuracy:
/// - Strict title + artist + duration validation on EVERY provider (never loads a wrong song!)
/// - Parallel race across LRCLIB Exact, LRCLIB Search, NetEase (strictly verified), and Lyrics.ovh
/// - Honest synced vs unsynced distinction: NEVER fakes broken character-count timestamps!
///   Real synced LRC highlights accurately; plain lyrics open as clean scrollable text!
/// - Cache version prefix `v3_` automatically ignores any old inaccurate cache entries.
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

    private static readonly Regex SpeedAlteredRegex = new(
        @"\b(slowed|sped\s*up|nightcore|chopped|screwed|reverb(ed)?)\b|s\s*l\s*o\s*w\s*e\s*d",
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

        var cacheFile = Path.Combine(_cacheDir, "v16_" + HashKey(trackKey) + ".json");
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
                bestRemixPlain.Source = "Ремикс (без таймкодов)";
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
            // providers (Apple TTML / LyricsPlus / Kugou) up to 3.2s to finish and upgrade before caching!
            int waitBudget = bestLineSynced is not null
                ? Math.Max(100, 3200 - (int)(Environment.TickCount64 - raceStart))
                : 4000;
            if (bestLineSynced is not null && Environment.TickCount64 - raceStart >= 3200)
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

                // 1. Apple Music TTML word-sync -> ULTIMATE GOLD STANDARD, return IMMEDIATELY!
                if (doneTask == appleTtmlTask && res.Synced && res.HasWordTiming && res.Lines.Count >= 3)
                    return SaveAndReturn(cacheFile, res);

                // 2. Other true word-by-word karaoke (LyricsPlus/QQ/Kugou/NetEase):
                //    Give Apple TTML up to 1.8s to finish first so a slightly faster Kugou Chinese-master track
                //    NEVER beats Apple Music's international studio master (e.g. Another Love +2.0s Kugou lag)!
                if (res.Synced && res.HasWordTiming && res.Lines.Count >= 3)
                {
                    if (!appleTtmlTask.IsCompleted)
                    {
                        var appleCheck = await Task.WhenAny(appleTtmlTask, Task.Delay(1800));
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
            CompletedOrNull(appleTtmlTask),
            CompletedOrNull(lyricsPlusTask),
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
                    basePlain.Source = "Другая версия (без таймкодов)";
                    return SaveAndReturn(cacheFile, basePlain);
                }
            }
        }

        if (bestPlain is not null)
        {
            bestPlain.Synced = false;
            bestPlain.HasWordTiming = false;
            bestPlain.Lines = new List<LyricsLineDto>();
            bestPlain.Source = string.IsNullOrEmpty(bestPlain.Source) ? "Без таймкодов" : $"{bestPlain.Source} (без таймкодов)";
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

        var refMap = new Dictionary<string, double>(StringComparer.Ordinal);
        foreach (var rl in lrcRef.Lines)
        {
            var k = LineKey(rl.Text);
            if (k.Length >= 6 && !refMap.ContainsKey(k))
                refMap[k] = rl.TimeMs;
        }

        var deltas = new List<double>();
        foreach (var wl in wordTrack.Lines)
        {
            var k = LineKey(wl.Text);
            if (k.Length >= 6 && refMap.TryGetValue(k, out var refMs))
            {
                double d = refMs - wl.TimeMs;
                if (Math.Abs(d) <= 12_000)
                    deltas.Add(d);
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
                line.TimeMs = cleaned[^1].TimeMs + 160;
                if (line.EndMs <= line.TimeMs + 250) line.EndMs = line.TimeMs + 500;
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

        for (int i = 0; i < lines.Count; i++)
        {
            var cur = lines[i];
            if (cur.Words is null || cur.Words.Count == 0) continue;

            // Clamp internal word EndMs overlaps cleanly without moving any word's TimeMs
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
                if (nextStart <= cur.TimeMs + 120.0) continue;

                // Only trim trailing reverb tail past nextStart — NEVER shift TimeMs earlier!
                double maxFinish = nextStart - 15.0;
                foreach (var w in cur.Words)
                {
                    if (w.EndMs > maxFinish && w.TimeMs < maxFinish - 45.0)
                    {
                        w.EndMs = Math.Round(maxFinish, 1);
                    }
                }
                if (cur.EndMs > maxFinish && cur.TimeMs < maxFinish - 120.0)
                {
                    cur.EndMs = Math.Round(maxFinish, 1);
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
                                Source = "NetEase (пословно)",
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
                            Source = hasEnhancedWords ? "NetEase (пословно)" : "NetEase",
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
                    Source = "Kugou (пословно)",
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
                        // Space between <span> elements terminates the current word cleanly
                        if (string.IsNullOrWhiteSpace(txt.Value) && curWord is not null)
                        {
                            words.Add(curWord);
                            curWord = null;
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
                Source = realWordSync ? "Apple Music (пословно)" : "Apple Music",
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
    /// LyricsPlus multi-aggregator (`lyricsplus.prjktla.my.id`):
    /// Aggregates Apple Music + QQ Music + Musixmatch + Spotify word-by-word karaoke!
    /// </summary>
    private async Task<LyricsPayloadDto?> TryLyricsPlusAsync(string trackKey, string title, string artist, double durationSec)
    {
        try
        {
            var url = $"https://lyricsplus.prjktla.my.id/v2/lyrics/get?title={Uri.EscapeDataString(title)}&artist={Uri.EscapeDataString(artist)}";
            if (durationSec > 10)
                url += $"&duration={(int)Math.Round(durationSec)}";

            using var resp = await Http.GetAsync(url);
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

            var rawItems = new List<(double Start, double Dur, string Text, List<LyricsWordDto> Words)>();
            int linesWithWords = 0;

            foreach (var item in lyrArr.EnumerateArray())
            {
                double lineStart = item.TryGetProperty("time", out var tP) && tP.ValueKind == JsonValueKind.Number ? tP.GetDouble() : -1;
                double lineDur = item.TryGetProperty("duration", out var dP) && dP.ValueKind == JsonValueKind.Number ? dP.GetDouble() : 3000;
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
                rawItems.Add((lineStart, Math.Max(400, lineDur), finalText, words));
            }

            if (rawItems.Count < 4) return null;
            rawItems.Sort((a, b) => a.Start.CompareTo(b.Start));

            // Self-calibrate singing speed (ms/syllable) from this song's own dense lines!
            double songMsPerSyl = ComputeSongMsPerSyllable(rawItems.Select(x => (x.Start, x.Text)).ToList());

            var lines = new List<LyricsLineDto>(rawItems.Count);
            for (int i = 0; i < rawItems.Count; i++)
            {
                var cur = rawItems[i];
                double nextTime = i + 1 < rawItems.Count ? rawItems[i + 1].Start : cur.Start + cur.Dur;
                double gap = Math.Max(500, Math.Min(Math.Max(cur.Dur, 500), Math.Max(500, nextTime - cur.Start)));

                var words = cur.Words;
                double endMs;
                if (words.Count > 0)
                {
                    endMs = Math.Max(cur.Start + 400, Math.Max(cur.Start + cur.Dur, words[^1].EndMs));
                }
                else
                {
                    double realisticVocalSpan = EstimateLineVocalSpanMs(cur.Text, gap, songMsPerSyl);
                    endMs = cur.Start + Math.Max(450, realisticVocalSpan);
                    words = InterpolateWordsCapped(cur.Text, cur.Start, endMs);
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
                Source = realWordSync ? $"{upstreamSrc} (пословно)" : upstreamSrc,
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
                    Source = hasEnhancedWords ? "LRCLIB (пословно)" : "LRCLIB",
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

            foreach (Match m in matches)
            {
                double timeMs = ParseTimeMs(m.Groups[1].Value, m.Groups[2].Value, m.Groups[3].Value);
                var words = ParseEnhancedWords(textPart);
                if (words.Count > 0) enhancedCount++;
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

        // Self-calibrate singing pace (ms/syllable) directly from this song's own consecutive dense lines!
        double songMsPerSyl = ComputeSongMsPerSyllable(rawLines.Select(l => (l.TimeMs, l.Text)).ToList());

        for (int i = 0; i < rawLines.Count; i++)
        {
            var cur = rawLines[i];
            double nextTime = i + 1 < rawLines.Count
                ? rawLines[i + 1].TimeMs
                : Math.Max(cur.TimeMs + 4200, trackDurationMs);

            double gap = Math.Max(420, nextTime - cur.TimeMs);
            double vocalSpan = EstimateLineVocalSpanMs(cur.Text, gap, songMsPerSyl);

            cur.EndMs = cur.TimeMs + Math.Max(340, vocalSpan);

            if (cur.Words.Count == 0)
            {
                cur.Words = InterpolateWordsCapped(cur.Text, cur.TimeMs, cur.EndMs);
            }
            else
            {
                for (int w = 0; w < cur.Words.Count; w++)
                {
                    cur.Words[w].EndMs = w + 1 < cur.Words.Count ? Math.Max(cur.Words[w].TimeMs + 50, cur.Words[w + 1].TimeMs) : cur.EndMs;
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

    private static bool IsVowelChar(char c) =>
        "aeiouyäöüаеёиоуыэюяAEIOUYÄÖÜАЕЁИОУЫЭЮЯ".IndexOf(c) >= 0;

    private static int CountSyllables(string text)
    {
        var tokens = text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        int syllables = 0;
        foreach (var tok in tokens)
        {
            int v = 0;
            foreach (char c in tok) if (IsVowelChar(c)) v++;
            syllables += Math.Max(1, v);
        }
        return Math.Max(1, syllables);
    }

    /// <summary>
    /// Calibrates the song's own natural singing tempo (ms per syllable) from consecutive dense lines.
    /// Prevents lines before long instrumental pauses from dragging 2-3s behind the singer!
    /// </summary>
    private static double ComputeSongMsPerSyllable(IReadOnlyList<(double TimeMs, string Text)> lines)
    {
        var rates = new List<double>();
        for (int i = 0; i + 1 < lines.Count; i++)
        {
            double gap = lines[i + 1].TimeMs - lines[i].TimeMs;
            if (gap < 500 || gap > 6500) continue;
            int syl = CountSyllables(lines[i].Text);
            if (syl < 4) continue;
            double rate = gap / syl;
            if (rate is >= 85 and <= 420)
                rates.Add(rate);
        }
        if (rates.Count < 3) return 210.0;
        rates.Sort();
        // 45th percentile tracks active singing cadence while ignoring lines with medium breath gaps
        double p45 = rates[(int)(rates.Count * 0.45)];
        return Math.Clamp(p45, 125.0, 300.0);
    }

    /// <summary>
    /// Estimates the true vocal singing span inside a line-only LRC/Apple-Line gap using the song's own tempo:
    /// - Back-to-back dense lines track the exact beat gap cleanly
    /// - Lines followed by a breath/instrumental pause finish at the song's calibrated syllable pace!
    /// </summary>
    private static double EstimateLineVocalSpanMs(string text, double gapMs, double songMsPerSyl = 210.0)
    {
        var tokens = text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        int words = Math.Max(1, tokens.Length);
        int syllables = CountSyllables(text);

        double msPerWord = gapMs / words;
        double fillRatio = msPerWord < 280 ? 0.94 : msPerWord < 480 ? 0.90 : 0.84;
        // Song-calibrated vocal ceiling so pause-followed lines never drag into silence while keeping exact honest pace
        double syllableCeiling = Math.Max(480, syllables * songMsPerSyl * 1.06 + 150.0);
        return Math.Min(Math.Max(300.0, gapMs - 20.0), Math.Min(gapMs * fillRatio, syllableCeiling));
    }

    private static double ComputeMusicalWordWeight(string token, bool isLastWord, double avgMsPerWord)
    {
        int vowels = 0;
        foreach (char c in token)
        {
            if (IsVowelChar(c)) vowels++;
        }

        // Singing pace tracks syllables (vowels) + slight consonant weight
        double weight = Math.Max(1.0, vowels) * 1.45 + Math.Min(6, token.Length) * 0.20;

        // Brief vocal sustain / breath at mid-line punctuation
        if (token.EndsWith(',') || token.EndsWith(';') || token.EndsWith('…') || token.EndsWith("..."))
            weight *= avgMsPerWord < 290 ? 1.05 : 1.15;

        // Neutral weight on normal/fast lines, natural sustain only on slow ballads
        if (isLastWord && avgMsPerWord >= 520)
            weight *= 1.14;

        return weight;
    }

    public static List<LyricsWordDto> InterpolateWordsForLine(string text, double startMs, double endMs) =>
        InterpolateWordsCapped(text, startMs, endMs);

    private static List<LyricsWordDto> InterpolateWordsCapped(string text, double startMs, double endMs)
    {
        // Split on ALL Unicode whitespace (fixes U+205F medium mathematical spaces in Apple/LRCLIB Russian lyrics!)
        var tokens = text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        if (tokens.Length == 0) return new List<LyricsWordDto>();

        double rawSpan = Math.Max(320, endMs - startMs);
        double avgMsPerWord = rawSpan / tokens.Length;
        // Start right at line timestamp (0ms artificial lead-in delay!) so words never lag behind vocal onset
        double span = rawSpan;

        var weights = new double[tokens.Length];
        double totalWeight = 0;
        for (int i = 0; i < tokens.Length; i++)
        {
            weights[i] = ComputeMusicalWordWeight(tokens[i], isLastWord: i == tokens.Length - 1, avgMsPerWord);
            totalWeight += weights[i];
        }

        double cursor = startMs;
        var words = new List<LyricsWordDto>(tokens.Length);
        for (int i = 0; i < tokens.Length; i++)
        {
            double dur = span * (weights[i] / Math.Max(0.1, totalWeight));
            words.Add(new LyricsWordDto
            {
                TimeMs = cursor,
                EndMs = cursor + dur,
                Text = tokens[i]
            });
            cursor += dur;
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
