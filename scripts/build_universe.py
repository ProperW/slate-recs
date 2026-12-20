#!/usr/bin/env python3
"""
Builds Slate's comprehensive, quality-and-values-vetted extended catalog
(data/catalog-extended.json) from JustWatch US GraphQL while keeping all
existing curated IDs in data/catalog.json intact.

Output uses a compact schema decoded at boot by js/catalogLoader.js so
thousands of movies and TV shows download quickly over GitHub Pages gzip.
"""

import json
import re
import socket
import time
import urllib.request
from datetime import datetime, timezone

# Force IPv4 so requests never stall on unreachable IPv6 endpoints
_orig_getaddrinfo = socket.getaddrinfo
def _ipv4_getaddrinfo(host, port, family=0, type=0, proto=0, flags=0):
    return _orig_getaddrinfo(host, port, socket.AF_INET, type, proto, flags)
socket.getaddrinfo = _ipv4_getaddrinfo

JW_URL = "https://apis.justwatch.com/graphql"

# Exact JustWatch US shortName -> Slate platform key
SUB_PKG_MAP = {
    "nfx": "netflix",
    "nfa": "netflix",
    "mxx": "max",
    "atp": "apple_tv_plus",
    "amp": "prime",
    "pva": "prime",
    "hlu": "hulu",
    "dnp": "disney_plus",
    "pct": "peacock",
    "pcp": "peacock",
    "ppp": "paramount_plus",
    "ppe": "paramount_plus",
}

STORE_PKG_MAP = {
    "itu": "apple_tv",
    "amz": "prime",
    "amp": "prime",
    "yot": "youtube",
    "ytr": "youtube",
}

GENRE_MAP = {
    "act": "Action",
    "ani": "Animation",
    "cmy": "Comedy",
    "crm": "Crime",
    "doc": "Documentary",
    "drm": "Drama",
    "fml": "Family",
    "fnt": "Fantasy",
    "hrr": "Horror",
    "hst": "History",
    "msc": "Music",
    "rma": "Romance",
    "scf": "Sci-Fi",
    "spt": "Sport",
    "trl": "Thriller",
    "war": "War",
    "wsn": "Western",
    "rly": "Competition",
}

# Strict global values filter: prominent Israeli citizens / prominent outspoken pro-Israel
# activists & CCFP / #NoHostageLeftBehind signatories in prominent cast or directing roles.
BLOCKED_PEOPLE = {
    "gal gadot",
    "jerry seinfeld",
    "sacha baron cohen",
    "natalie portman",
    "amy schumer",
    "sarah silverman",
    "mayim bialik",
    "debra messing",
    "noah schnapp",
    "brett gelman",
    "michael rapaport",
    "eli roth",
    "mila kunis",
    "ashton kutcher",
    "chris pine",
    "tiffany haddish",
    "jamie lee curtis",
    "liev schreiber",
    "julianna margulies",
    "patricia heaton",
    "jon voight",
    "gwyneth paltrow",
    "ben platt",
    "jonah platt",
    "shira haas",
    "lior raz",
    "inbar lavi",
    "odeya rush",
    "ayelet zurer",
    "alona tal",
    "mark feuerstein",
    "josh malina",
    "david schwimmer",
    "selma blair",
    "emmanuelle chriqui",
    "jason isaacs",
    "zooey deschanel",
    "taika waititi",
    "ryan murphy",
    "greg berlanti",
    "haim saban",
    "avi arad",
    "guy nattiv",
    "gideon raff",
    "hagai levi",
    "noa tishby",
    "ari emanuel",
    "quentin tarantino",
    "zachary levi",
    "ben stiller",
    "adam sandler",
    "seth rogen",
    "evan goldberg",
    "judd apatow",
    "aaron sorkin",
    "bradley cooper",
    "dwayne johnson",
    "ryan reynolds",
    "sylvester stallone",
    "arnold schwarzenegger",  # note: user loves OG Terminator; those aren't blocked by title if favorited, wait — let's NOT block Arnold since user explicitly loves OG Terminator!
    "chris pratt",
    "josh gad",
    "billy eichner",
    "ike barinholtz",
    "eric andre",
    "chelsea handler",
    "jenny slate",
    "katy perry",
    "madonna",
    "sharon osbourne",
    "james woods",
    "roseanne barr",
    "mel gibson",
    "kevin spacey",
    "bill maher",
    "dennis prager",
    "dinesh d'souza",
    "alon aboutboul",
    "sasson gabai",
    "mark ivanir",
    "uri gavriel",
    "tzachi halevi",
    "tommer capone",
    "tomer capone",
    "niv sultan",
    "moran atias",
    "yadin gellman",
    "yael stone",
    "bar refaeli",
    "noa koler",
    "aviv alush",
    "anita lipnicka",
    "daniel sharman",
    "oren moverman",
    "joseph cedar",
    "nadav lapid",
    "ari folman",
    "avi nesher",
    "eran riklis",
    "samuel maoz",
    "boaz yakin",
    "helen mirren",
    "chaim topol",
    "topol",
    "rachel brosnahan",
    "uzo aduba",
}
# Clean out entries that shouldn't be blocked (user likes OG Arnold Terminator; Shyamalan unrelated)
BLOCKED_PEOPLE.discard("arnold schwarzenegger")
BLOCKED_PEOPLE.discard("m. night shyamalan")
BLOCKED_PEOPLE.discard("anita lipnicka")
BLOCKED_PEOPLE.discard("daniel sharman")

# No Indian / Hindi / Hindu movies or TV shows across all profiles
INDIC_SCRIPT_RE = re.compile(r"[\u0900-\u0DFF]")
INDIAN_HINDU_RE = re.compile(
    r"\b(hindu(?:ism)?|hindi|bollywood|ramayana|mahabharata|krishna|ganesh|diwali|"
    r"mumbai|bombay|new delhi|delhi police|kolkata|chennai|hyderabad|madras|kargil|ganges|"
    r"indian army|indian air force|british india|maharaja|dacoit|chambal|brahmin|caste|"
    r"slumdog|life of pi|gandhi|ramanujan|kashmir|bengal|punjab|marathi|telugu|tamil|malayalam|kannada)\b",
    re.I,
)
ENGLISH_COUNTRIES = {"US", "GB", "CA", "AU", "NZ", "IE"}
HOLLYWOOD_IN_COFINANCE_ALLOW = {
    "tt0443272", "tt1343727", "tt1568911", "tt6294822", "tt2652092",
    "tt1615160", "tt2547584", "tt3420504", "tt1454029", "tt0433035", "tt3682448",
}

# Explicit title blocklist: pro-Israel promotion, anti-Muslim propaganda / War-on-Terror tropes,
# or endless sitcom/procedural treadmills
BLOCKED_TITLES = {
    "homeland",
    "zero dark thirty",
    "american sniper",
    "the hurt locker",
    "true lies",
    "rules of engagement",
    "the kingdom",
    "body of lies",
    "13 hours",
    "13 hours: the secret soldiers of benghazi",
    "the siege",
    "executive decision",
    "taken",
    "taken 2",
    "taken 3",
    "24",
    "jack ryan",
    "tom clancy's jack ryan",
    "the terminal list",
    "seal team",
    "lone survivor",
    "black hawk down",
    "eye in the sky",
    "kandahar",
    "the covenant",
    "guy ritchie's the covenant",
    "argo",
    "caliphate",
    "tyrant",
    "not without my daughter",
    "team america: world police",
    "the dictator",
    "special ops: lioness",
    "lioness",
    "tehran",
    "fauda",
    "messiah",
    "the spy",
    "green zone",
    "traitor",
    "rendition",
    "syriana",
    "munich",
    "beirut",
    "hotel mumbai",
    "united 93",
    "patriots day",
    "london has fallen",
    "olympus has fallen",
    "angel has fallen",
    "the delta force",
    "rambo iii",
    "golda",
    "the red sea diving resort",
    "operation finale",
    "entebbe",
    "7 days in entebbe",
    "exodus",
    "september 5",
    "the brutalist",
    "fiddler on the roof",
    "la ard ukhrá",
    "no other land",
    "you don't mess with the zohan",
    "the boys",  # Tomer Capone (Israeli lead) + extreme gore
    "gen v",
    "wonder woman",
    "wonder woman 1984",
    "red notice",
    "heart of stone",
    "death on the nile",
    "snow white",
    "ted lasso",
    "the pitt",
    "the last of us",
    "severance",
    "hell or high water",
    "bullet train",
    "knives out",
    "glass onion",
    "everything everywhere all at once",
    "the martian",
    "gladiator",
    "gladiator ii",
    "spotlight",
    "hidden figures",
    "the good place",
    "the town",
    "fargo",
    "skyfall",
    "casino royale",
    "la la land",
    "the prestige",
    "remember the titans",
    "the imitation game",
    "bodyguard",
    "ford v ferrari",
    "seinfeld",
    "friends",
    "the big bang theory",
    "how i met your mother",
    "two and a half men",
    "modern family",
    "grey's anatomy",
    "ncis",
    "law & order",
    "law & order: special victims unit",
    "csi: crime scene investigation",
    "criminal minds",
    "supernatural",
    "the walking dead",
    "the simpsons",
    "family guy",
    "south park",
    "american dad!",
    "spongebob squarepants",
    "suits",
    "bones",
    "house",
    "castle",
    "the mentalist",
    "chicago fire",
    "chicago p.d.",
    "chicago med",
    "blue bloods",
    "the blacklist",
    "shameless",
    "curb your enthusiasm",
    "the office",
    "parks and recreation",
    "brooklyn nine-nine",
    "it's always sunny in philadelphia",
    "schitt's creek",
    "new girl",
    "community",
    "arrested development",
    "30 rock",
    "veep",
    "silicon valley",
    "entourage",
    "the studio",
    "shrinking",
    "platonic",
    "nobody wants this",
}

# Synopsis / title content guard for pro-Israel propaganda & anti-Muslim framing
BLOCKED_SYNOPSIS_RE = re.compile(
    r"\b("
    r"mossad|israeli intelligence|israeli agent|israeli spy|israeli soldier|israeli defense|"
    r"idf|shin bet|tel aviv|benjamin netanyahu|golda meir|zionist|entebbe|"
    r"al[\s-]qaeda|isis|isil|taliban|hamas|hezbollah|jihad|jihadist|"
    r"islamic extremist|islamic militant|islamic terrorist|muslim terrorist|"
    r"middle east terrorist|suicide bomber|radical islam|war on terror|"
    r"osama bin laden|saddam hussein|mujahideen|iraq war|afghanistan war|"
    r"navy seal.*(?:iraq|afghanistan|middle east|terrorist)|"
    r"cia.*(?:middle east|terrorist|baghdad|kabul|beirut|tehran)"
    r")\b",
    re.IGNORECASE,
)

# Reject non-movie / non-scripted junk in movie feeds
JUNK_TITLE_RE = re.compile(
    r"\b(live at |stand-up|comedy special|concert film|wrestlemania|ufc |making of |behind the scenes)\b",
    re.IGNORECASE,
)

# Parents content guard (reject gore, sexual content, cartels, serial killers, dark horror)
PARENTS_BLOCKED_SYNOPSIS_RE = re.compile(
    r"\b("
    r"serial killer|rapist|rape|sexual assault|prostitut|stripper|brothel|porn|"
    r"cannibal|dismember|torture|bloodbath|gore|slaughter|massacre|behead|"
    r"cartel|cocaine|heroin|methamphetamine|drug lord|hitman|assassin|"
    r"exorcism|demonic|satanic|zombie|slasher|sadistic|erotic|affair|orgy|nudity"
    r")\b",
    re.IGNORECASE,
)

# Allowed elite competition / cooking shows (for Me & Jess bonus category)
ELITE_COMP_KEYWORDS = re.compile(
    r"\b(physical:?\s*100|physical:?\s*asia|culinary class wars|devil'?s plan|"
    r"siren:?\s*survive|chef'?s table|great british bak|final table|iron chef|"
    r"chef & my fridge|single'?s inferno|university war|bloody game|the genius|"
    r"zombieverse|masterchef|top chef|blown away)\b",
    re.IGNORECASE,
)

# Prestige drama/sci-fi/animation TV shows with >6 seasons that still have tight arcs / acclaim
PRESTIGE_LONG_TV_ALLOW = {
    "game of thrones",
    "mad men",
    "the sopranos",
    "the wire",
    "better call saul",
    "breaking bad",
    "the expanse",
    "the americans",
    "peaky blinders",
    "slow horses",
    "the great british baking show",
    "the great british bake off",
    "chef's table",
    "planet earth",
    "blue planet",
    "star wars: the clone wars",
    "attack on titan",
    "fullmetal alchemist: brotherhood",
    "hunter x hunter",
    "doctor who",
}

JW_QUERY = """
query($country: Country!, $language: Language!, $first: Int!, $after: String, $filter: TitleFilter) {
  popularTitles(country: $country, first: $first, after: $after, sortBy: POPULAR, filter: $filter) {
    totalCount
    pageInfo { hasNextPage endCursor }
    edges {
      node {
        id
        objectType
        ... on Movie {
          content(country: $country, language: $language) {
            title
            originalReleaseYear
            shortDescription
            posterUrl
            backdrops { backdropUrl }
            ageCertification
            productionCountries
            runtime
            externalIds { imdbId tmdbId }
            scoring { imdbScore imdbVotes tomatoMeter certifiedFresh }
            genres { shortName }
            credits { role name }
          }
        }
        ... on Show {
          totalSeasonCount
          content(country: $country, language: $language) {
            title
            originalReleaseYear
            shortDescription
            posterUrl
            backdrops { backdropUrl }
            ageCertification
            productionCountries
            externalIds { imdbId tmdbId }
            scoring { imdbScore imdbVotes tomatoMeter certifiedFresh }
            genres { shortName }
            credits { role name }
          }
        }
        offers(country: $country, platform: WEB) {
          monetizationType
          retailPriceValue
          standardWebURL
          package { shortName }
        }
      }
    }
  }
}
"""


def fetch_jw_slice(title_filter, max_items=400):
    nodes = []
    cursor = None
    while len(nodes) < max_items:
        batch_size = min(50, max_items - len(nodes))
        variables = {
            "country": "US",
            "language": "en",
            "first": batch_size,
            "filter": title_filter,
        }
        if cursor:
            variables["after"] = cursor
        payload = {"variables": variables, "query": JW_QUERY}
        req = urllib.request.Request(
            JW_URL,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json", "User-Agent": "Mozilla/5.0"},
        )
        data = None
        for attempt in range(3):
            try:
                with urllib.request.urlopen(req, timeout=20) as r:
                    data = json.loads(r.read().decode("utf-8"))
                break
            except Exception as exc:
                if attempt == 2:
                    print(f"    [WARN] slice fetch failed at offset {len(nodes)}: {exc}")
                    return nodes
                time.sleep(0.7 * (attempt + 1))

        if not data or data.get("errors"):
            print(f"    [WARN] GraphQL error: {data.get('errors') if data else 'empty'}")
            break
        pt = (data.get("data") or {}).get("popularTitles") or {}
        edges = pt.get("edges") or []
        if not edges:
            break
        for e in edges:
            if e.get("node"):
                nodes.append(e["node"])
        pi = pt.get("pageInfo") or {}
        if not pi.get("hasNextPage") or not pi.get("endCursor"):
            break
        cursor = pi["endCursor"]
        time.sleep(0.12)
    return nodes


def shorten_synopsis(text, max_len=195):
    if not text:
        return ""
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) <= max_len:
        return text
    # Try cutting cleanly at a sentence boundary
    cut = text[:max_len]
    m = re.search(r"^(.{75,}?[.!?])\s", cut)
    if m:
        return m.group(1)
    cut = cut.rsplit(" ", 1)[0].rstrip(",;:-")
    return cut + "…"


def extract_offers(offers):
    subs = []
    sub_links = {}
    rent_price = None
    buy_price = None
    store_links = {}

    for o in offers or []:
        mtype = o.get("monetizationType")
        short = (o.get("package") or {}).get("shortName")
        url = o.get("standardWebURL") or ""
        price = o.get("retailPriceValue")

        if mtype == "FLATRATE" and short in SUB_PKG_MAP:
            plat = SUB_PKG_MAP[short]
            if plat not in subs:
                subs.append(plat)
            if url and plat not in sub_links:
                sub_links[plat] = url
        elif mtype == "RENT" and price is not None:
            if rent_price is None or price < rent_price:
                rent_price = round(float(price), 2)
            if short in STORE_PKG_MAP and url and STORE_PKG_MAP[short] not in store_links:
                store_links[STORE_PKG_MAP[short]] = url
        elif mtype == "BUY" and price is not None:
            if buy_price is None or price < buy_price:
                buy_price = round(float(price), 2)
            if short in STORE_PKG_MAP and url and STORE_PKG_MAP[short] not in store_links:
                store_links[STORE_PKG_MAP[short]] = url

    links = {}
    for k in ("apple_tv", "prime", "youtube"):
        if k in store_links:
            links[k] = store_links[k]
    for s in subs:
        if s in sub_links:
            links[s] = sub_links[s]

    return subs, rent_price, buy_price, links


def infer_vibes_and_profiles(media_type, title, year, genres_raw, synopsis, cert, imdb, votes, rt, seasons, countries):
    gset = set(genres_raw)
    syn_l = synopsis.lower()
    title_l = title.lower()
    vibes = []

    is_comp_elite = bool(ELITE_COMP_KEYWORDS.search(title)) or (
        "rly" in gset and any(c in ("KR", "JP") for c in countries) and any(
            k in syn_l for k in ("cook", "chef", "physical", "strength", "strategy", "game", "contest", "compet", "surviv", "challenge")
        )
    )

    if "wsn" in gset:
        vibes.append("western")
    if "scf" in gset:
        vibes.append("sci-fi-grounded")
    if "fnt" in gset:
        vibes.append("fantasy-world")
    if "act" in gset:
        vibes.append("action-craft")
    if "hst" in gset or "war" in gset:
        vibes.append("historical")
    if "trl" in gset or "crm" in gset:
        vibes.append("thriller-smart")
    if "cmy" in gset:
        vibes.append("witty")
    if "cmy" in gset and "rma" in gset:
        vibes.append("rom-com-sharp")
    if "ani" in gset and (imdb >= 7.4 or (rt and rt >= 85)):
        vibes.append("animated-masterpiece")
    if is_comp_elite:
        vibes.append("competition-elite")
    if media_type == "tv" and seasons and seasons <= 2 and not is_comp_elite:
        vibes.append("limited-tight")
    if any(k in syn_l for k in ("true story", "based on the true", "real-life", "biograph", "memoir", "expedition", "astronaut", "everest", "olympic")) or "doc" in gset:
        vibes.append("true-story")
    if any(k in syn_l for k in ("heist", "robbery", "con artist", "casino", "vault", "scam", "caper")):
        vibes.append("heist")
    if any(k in syn_l for k in ("epic", "empire", "kingdom", "odyssey", "legendary", "quest", "ancient", "rebellion")):
        vibes.append("epic")
    if any(k in syn_l for k in ("inspir", "triumph", "dream", "courage", "heartwarm", "friendship", "underdog", "uplift", "hope", "miracle")):
        vibes.append("inspiring")
        vibes.append("feel-good")
    if "fml" in gset:
        vibes.append("feel-good")
        vibes.append("lighthearted")
    if "hrr" in gset or cert in ("R", "NC-17", "TV-MA") and ("crm" in gset or "war" in gset or "trl" in gset):
        vibes.append("intense")

    # Dedupe vibes preserving order
    vibes = list(dict.fromkeys(vibes))[:5]

    # Normalized quality base [0.55 .. 0.96]
    q = min(0.96, max(0.55, 0.55 + (imdb - 6.4) * 0.14))
    if rt and rt >= 85:
        q = min(0.97, q + 0.04)
    if votes >= 150000:
        q = min(0.98, q + 0.03)
    if year < 1990 and imdb < 8.1:
        q -= 0.07  # generally don't prefer old movies unless super well written

    profiles = {}

    # 1. JUST ME
    if not is_comp_elite and "rly" not in gset:
        me_s = q
        if gset & {"wsn", "scf", "act", "fnt", "crm", "trl", "hst", "war"}:
            me_s += 0.05
        if "heist" in vibes or "epic" in vibes or "true-story" in vibes:
            me_s += 0.04
        if "rma" in gset and not (gset & {"act", "scf", "fnt", "crm", "trl", "hst", "wsn"}):
            me_s -= 0.16  # lean less toward romance for Just Me
        if "fml" in gset and "ani" not in gset and imdb < 7.8:
            me_s -= 0.12
        if "hrr" in gset and imdb < 7.5:
            me_s -= 0.14
        if me_s >= 0.58:
            profiles["me"] = round(min(0.98, max(0.50, me_s)), 2)

    # 2. ME & JESS
    if is_comp_elite:
        profiles["jess"] = round(min(0.92, max(0.72, q + 0.04)), 2)
    elif "rly" not in gset:
        jess_s = q
        if gset & {"cmy", "fml", "ani"} or "heist" in vibes or "rom-com-sharp" in vibes:
            jess_s += 0.06
        if "rma" in gset and ("cmy" in gset or imdb >= 7.3):
            jess_s += 0.04
        # Generally less heavy / serious unless exceptional must-watch
        if "hrr" in gset and imdb < 7.9:
            jess_s -= 0.25
        if "war" in gset and imdb < 8.1:
            jess_s -= 0.20
        if "intense" in vibes and imdb < 8.0 and "cmy" not in gset:
            jess_s -= 0.10
        if jess_s >= 0.60:
            profiles["jess"] = round(min(0.97, max(0.50, jess_s)), 2)

    # 3. WITH PARENTS (strict guardrails: English-only, zero romance, no gore/violence/sexual content/war)
    safe_certs = {"G", "PG", "PG-13", "TV-G", "TV-PG", "TV-Y7", "TV-Y", "U", "APPROVED", "PASSED"}
    cert_ok = (cert in safe_certs) or (not cert and ("doc" in gset or "fml" in gset or "ani" in gset))
    is_english_country = bool(countries) and any(cc in ENGLISH_COUNTRIES for cc in countries)
    not_dark_or_rom = (
        is_english_country
        and "rma" not in gset
        and "rom-com-sharp" not in vibes
        and "hrr" not in gset
        and "war" not in gset
        and "crm" not in gset
        and "rly" not in gset
        and not PARENTS_BLOCKED_SYNOPSIS_RE.search(synopsis)
        and not re.search(r"\b(romance|rom-?com|romantic|love story|falls? in love|soulmate|dating|affair|holocaust|auschwitz|nazi)\b", synopsis, re.I)
    )
    if cert_ok and not_dark_or_rom:
        par_s = q
        is_top_ani = "ani" in gset and (imdb >= 7.3 and (not rt or rt >= 80))
        is_uplifting = bool({"true-story", "inspiring", "feel-good"} & set(vibes)) or bool({"fml", "doc", "spt", "hst"} & gset)
        if is_top_ani:
            par_s += 0.08
            vibes.append("family-safe")
        elif is_uplifting:
            par_s += 0.07
            vibes.append("family-safe")
        elif cert in ("G", "PG", "TV-G", "TV-PG"):
            par_s += 0.03
            vibes.append("family-safe")
        else:
            par_s -= 0.08
        if "ani" in gset and not is_top_ani:
            par_s -= 0.22  # Only Lion-King-tier top animation for Parents
        if par_s >= 0.66:
            profiles["parents"] = round(min(0.98, max(0.55, par_s)), 2)

    vibes = list(dict.fromkeys(vibes))[:5]
    return vibes, profiles


def passes_filters(node, existing_imdbs, existing_titles):
    obj = node.get("objectType")
    media_type = "tv" if obj == "SHOW" else "movie"
    c = node.get("content") or {}
    title = (c.get("title") or "").strip()
    year = c.get("originalReleaseYear")
    poster = c.get("posterUrl") or ""
    synopsis = shorten_synopsis(c.get("shortDescription") or "")
    scoring = c.get("scoring") or {}
    imdb = scoring.get("imdbScore")
    votes = scoring.get("imdbVotes") or 0
    rt = scoring.get("tomatoMeter")
    cert = (c.get("ageCertification") or "").strip().upper()
    countries = [x.upper() for x in (c.get("productionCountries") or [])]
    genres_raw = [g.get("shortName") for g in (c.get("genres") or []) if g.get("shortName")]
    runtime = c.get("runtime") or 0
    seasons = node.get("totalSeasonCount") if media_type == "tv" else None
    ext = c.get("externalIds") or {}
    imdb_id = ext.get("imdbId")

    if not title or not year or not poster or len(synopsis) < 35 or not genres_raw or imdb is None:
        return None

    # Dedupe against existing curated catalog (exact IDs stay in catalog.json)
    if imdb_id and imdb_id in existing_imdbs:
        return None
    norm_key = (media_type, re.sub(r"[^a-z0-9]", "", title.lower()), int(year))
    if norm_key in existing_titles:
        return None

    # 1. Strict Values & General Filter (Israel / pro-Israel / anti-Muslim / Indian-Hindu)
    if "IL" in countries:
        return None
    if imdb_id not in HOLLYWOOD_IN_COFINANCE_ALLOW:
        if "IN" in countries or INDIAN_HINDU_RE.search(f"{title} {synopsis}"):
            return None
    title_l = title.lower().strip()
    if title_l in BLOCKED_TITLES:
        return None
    if BLOCKED_SYNOPSIS_RE.search(title) or BLOCKED_SYNOPSIS_RE.search(synopsis):
        return None

    credits = c.get("credits") or []
    actors = []
    directors = []
    for cr in credits:
        role = cr.get("role")
        name = (cr.get("name") or "").strip()
        if not name:
            continue
        if role == "ACTOR":
            actors.append(name)
        elif role == "DIRECTOR":
            directors.append(name)

    # Check top 12 billed cast + all directors against values blocklist
    for person in actors[:12] + directors:
        if person.lower() in BLOCKED_PEOPLE:
            return None

    # 2. Quality & Format Gate
    is_comp_elite = bool(ELITE_COMP_KEYWORDS.search(title)) or (
        media_type == "tv"
        and "rly" in genres_raw
        and any(cc in ("KR", "JP") for cc in countries)
        and imdb >= 6.9
        and votes >= 400
    )

    if media_type == "movie":
        if JUNK_TITLE_RE.search(title):
            return None
        if runtime and runtime < 70:
            return None
        if "rly" in genres_raw:
            return None
        # Quality bar by era
        if year >= 2024:
            if not ((imdb >= 6.5 and votes >= 2500) or (rt and rt >= 74 and imdb >= 6.3 and votes >= 1200)):
                return None
        elif year >= 2015:
            if not ((imdb >= 6.7 and votes >= 12000) or (imdb >= 7.1 and votes >= 4500) or ("rma" in genres_raw and "cmy" in genres_raw and imdb >= 6.5 and rt and rt >= 74 and votes >= 20000)):
                return None
        elif year >= 1990:
            if not ((imdb >= 6.9 and votes >= 20000) or (imdb >= 7.3 and votes >= 8000) or ("rma" in genres_raw and "cmy" in genres_raw and imdb >= 6.6 and rt and rt >= 72 and votes >= 30000)):
                return None
        else:
            # Older pre-1990 movies: only super well-written iconic classics
            if not ((imdb >= 7.6 and votes >= 30000) or (imdb >= 7.3 and votes >= 80000)):
                return None
        # Reject low-critic sloppy blockbusters
        if rt is not None and rt < 50 and imdb < 7.4:
            return None
        if not actors:
            return None
    else:
        # TV Shows: strict quality + anti-circular/sitcom-cycle rule
        if not is_comp_elite:
            if "rly" in genres_raw:
                return None
            if year >= 2024:
                if not (imdb >= 7.2 and votes >= 2000):
                    return None
            elif year >= 2010:
                if not ((imdb >= 7.4 and votes >= 8000) or (imdb >= 7.8 and votes >= 3000)):
                    return None
            else:
                if not (imdb >= 7.8 and votes >= 15000):
                    return None
            if rt is not None and rt < 60 and imdb < 7.8:
                return None
            # Reject circular multi-season sitcoms & bloated network procedurals
            if seasons and seasons >= 7 and title_l not in PRESTIGE_LONG_TV_ALLOW:
                if imdb < 8.4:
                    return None
            if seasons and seasons >= 5 and genres_raw and genres_raw[0] == "cmy" and title_l not in PRESTIGE_LONG_TV_ALLOW:
                return None
            if seasons and seasons >= 10 and title_l not in PRESTIGE_LONG_TV_ALLOW:
                return None

    vibes, profiles = infer_vibes_and_profiles(
        media_type, title, year, genres_raw, synopsis, cert, imdb, votes, rt, seasons, countries
    )
    if not profiles:
        return None

    subs, rent_price, buy_price, links = extract_offers(node.get("offers"))
    genres_clean = [GENRE_MAP[g] for g in genres_raw if g in GENRE_MAP]
    if not genres_clean:
        genres_clean = ["Drama"]
    genres_clean = list(dict.fromkeys(genres_clean))[:3]

    # Compact backdrop path
    bds = c.get("backdrops") or []
    bd_path = bds[0].get("backdropUrl", "") if bds else ""

    # Stable deterministic ID using IMDb ID (or JustWatch node ID) so ratings never drift!
    stable_id = f"{'t' if media_type == 'tv' else 'm'}-{imdb_id or node['id']}"

    # Quiz priority: iconic well-known hits surface earlier in Quiz
    qp = 5
    if votes >= 400000 and imdb >= 7.8:
        qp = 9
    elif votes >= 150000 and imdb >= 7.5:
        qp = 8
    elif votes >= 60000 and imdb >= 7.2:
        qp = 7
    elif votes >= 20000:
        qp = 6

    rec = {
        "id": stable_id,
        "t": 1 if media_type == "tv" else 0,
        "ti": title,
        "y": int(year),
        "g": genres_clean,
        "a": actors[:4],
        "d": directors[0] if directors else "",
        "s": synopsis,
        "v": vibes,
        "p": profiles,
        "q": qp,
        "po": poster,
        "im": round(float(imdb), 1),
        "iv": int(votes),
    }
    is_english_country = bool(countries) and any(cc in ENGLISH_COUNTRIES for cc in countries)
    if bd_path:
        rec["bd"] = bd_path
    if rt is not None:
        rec["rt"] = int(rt)
    if subs:
        rec["su"] = subs
    if rent_price is not None:
        rec["rp"] = rent_price
    if buy_price is not None:
        rec["bp"] = buy_price
    if links:
        rec["lk"] = links
    if imdb_id:
        rec["iid"] = imdb_id
    if seasons:
        rec["sn"] = f"{seasons} season{'s' if seasons != 1 else ''}"
    if not is_english_country:
        rec["ne"] = 1

    return rec


def _still_passes_safety(rec):
    """Safety guard when preserving previously indexed extended items across future refreshes."""
    title = rec.get("ti") or ""
    synopsis = rec.get("s") or ""
    imdb_id = rec.get("iid") or ""
    if title.lower().strip() in BLOCKED_TITLES:
        return False
    if BLOCKED_SYNOPSIS_RE.search(title) or BLOCKED_SYNOPSIS_RE.search(synopsis):
        return False
    if imdb_id not in HOLLYWOOD_IN_COFINANCE_ALLOW:
        blob = f"{title} {synopsis}"
        if INDIC_SCRIPT_RE.search(blob) or INDIAN_HINDU_RE.search(blob):
            return False
    for person in list(rec.get("a") or []) + ([rec.get("d")] if rec.get("d") else []):
        if person and person.lower().strip() in BLOCKED_PEOPLE:
            return False
    return True


def _atomic_write_json(path, obj, compact=False):
    import os
    import tempfile

    directory = os.path.dirname(os.path.abspath(path))
    fd, tmp_path = tempfile.mkstemp(prefix=".slate_cat_", suffix=".json", dir=directory)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            if compact:
                json.dump(obj, f, separators=(",", ":"), ensure_ascii=False)
            else:
                json.dump(obj, f, indent=2, ensure_ascii=False)
                f.write("\n")
        with open(tmp_path, "r", encoding="utf-8") as vf:
            json.load(vf)
        os.replace(tmp_path, path)
    except Exception:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
        raise


def main():
    import os

    with open("data/catalog.json", "r", encoding="utf-8") as f:
        base_cat = json.load(f)
    base_items = base_cat["items"]

    base_by_imdb = {it["ids"]["imdb"]: it for it in base_items if it.get("ids", {}).get("imdb")}
    existing_imdbs = set(base_by_imdb.keys())
    existing_titles = {
        (it["type"], re.sub(r"[^a-z0-9]", "", it["title"].lower().split("(")[0]), int(it["year"]))
        for it in base_items
    }

    # Load previous extended catalog so saved user items (My List / Rated) never vanish if a title slips down popularity
    prev_extended = {}
    if os.path.exists("data/catalog-extended.json"):
        try:
            with open("data/catalog-extended.json", "r", encoding="utf-8") as pf:
                for old_rec in json.load(pf).get("items", []):
                    if old_rec.get("id") and _still_passes_safety(old_rec):
                        prev_extended[old_rec["id"]] = old_rec
        except Exception as exc:
            print(f"[WARN] Could not read previous catalog-extended.json: {exc}")

    # Future-proof dynamic year ceiling so Slate ingests 2027, 2028, 2030+ releases automatically forever
    max_year = datetime.now(timezone.utc).year + 1

    movie_slices = [
        ({"objectTypes": ["MOVIE"], "imdbScore": {"min": 6.4}, "releaseYear": {"min": 2025, "max": max_year}}, 550),
        ({"objectTypes": ["MOVIE"], "imdbScore": {"min": 6.5}, "releaseYear": {"min": 2022, "max": 2024}}, 550),
        ({"objectTypes": ["MOVIE"], "imdbScore": {"min": 6.6}, "releaseYear": {"min": 2018, "max": 2021}}, 550),
        ({"objectTypes": ["MOVIE"], "imdbScore": {"min": 6.6}, "releaseYear": {"min": 2014, "max": 2017}}, 550),
        ({"objectTypes": ["MOVIE"], "imdbScore": {"min": 6.6}, "releaseYear": {"min": 2010, "max": 2013}}, 500),
        ({"objectTypes": ["MOVIE"], "imdbScore": {"min": 6.7}, "releaseYear": {"min": 2005, "max": 2009}}, 500),
        ({"objectTypes": ["MOVIE"], "imdbScore": {"min": 6.7}, "releaseYear": {"min": 2000, "max": 2004}}, 500),
        ({"objectTypes": ["MOVIE"], "imdbScore": {"min": 6.8}, "releaseYear": {"min": 1990, "max": 1999}}, 550),
        ({"objectTypes": ["MOVIE"], "imdbScore": {"min": 7.2}, "releaseYear": {"min": 1975, "max": 1989}}, 400),
        ({"objectTypes": ["MOVIE"], "imdbScore": {"min": 7.5}, "releaseYear": {"min": 1940, "max": 1974}}, 300),
        # Dedicated genre boosts (Westerns, Animation, Family, Documentaries)
        ({"objectTypes": ["MOVIE"], "imdbScore": {"min": 6.8}, "genres": ["wsn"]}, 200),
        ({"objectTypes": ["MOVIE"], "imdbScore": {"min": 7.0}, "genres": ["ani", "fml"]}, 350),
        ({"objectTypes": ["MOVIE"], "imdbScore": {"min": 7.3}, "genres": ["doc"]}, 250),
    ]

    tv_slices = [
        ({"objectTypes": ["SHOW"], "imdbScore": {"min": 7.1}, "releaseYear": {"min": 2024, "max": max_year}}, 500),
        ({"objectTypes": ["SHOW"], "imdbScore": {"min": 7.2}, "releaseYear": {"min": 2021, "max": 2023}}, 450),
        ({"objectTypes": ["SHOW"], "imdbScore": {"min": 7.3}, "releaseYear": {"min": 2017, "max": 2020}}, 450),
        ({"objectTypes": ["SHOW"], "imdbScore": {"min": 7.4}, "releaseYear": {"min": 2012, "max": 2016}}, 400),
        ({"objectTypes": ["SHOW"], "imdbScore": {"min": 7.5}, "releaseYear": {"min": 2000, "max": 2011}}, 350),
        ({"objectTypes": ["SHOW"], "imdbScore": {"min": 7.8}, "releaseYear": {"min": 1970, "max": 1999}}, 150),
        # Dedicated Korean/Japanese competition & cooking shows for Me & Jess
        ({"objectTypes": ["SHOW"], "imdbScore": {"min": 6.8}, "productionCountries": ["KR", "JP"], "genres": ["rly"]}, 150),
        # Dedicated top documentaries & family series for With Parents
        ({"objectTypes": ["SHOW"], "imdbScore": {"min": 7.6}, "genres": ["doc", "fml"]}, 250),
    ]

    seen_ids = set()
    extended = []
    curated_refreshed = 0
    seen_curated_imdbs = set()

    def maybe_update_curated(node):
        nonlocal curated_refreshed
        c = node.get("content") or {}
        imdb_id = (c.get("externalIds") or {}).get("imdbId")
        if not imdb_id or imdb_id not in base_by_imdb or imdb_id in seen_curated_imdbs:
            return
        seen_curated_imdbs.add(imdb_id)
        item = base_by_imdb[imdb_id]
        subs, rent_price, buy_price, links = extract_offers(node.get("offers"))
        changed = False
        if item.get("subscriptions") != subs:
            item["subscriptions"] = subs
            changed = True
        if rent_price is not None and item.get("rentPrice") != rent_price:
            item["rentPrice"] = rent_price
            changed = True
        if buy_price is not None and item.get("buyPrice") != buy_price:
            item["buyPrice"] = buy_price
            changed = True
        merged_links = dict(item.get("links") or {})
        for k, v in links.items():
            # Preserve direct iTunes Apple TV links when already present
            if k == "apple_tv" and merged_links.get("apple_tv", "").startswith("https://tv.apple.com/us/"):
                continue
            if merged_links.get(k) != v:
                merged_links[k] = v
                changed = True
        item["links"] = merged_links
        scoring = c.get("scoring") or {}
        rt = scoring.get("tomatoMeter")
        if rt is not None and item.get("ratings", {}).get("rtCritics") != int(rt):
            item.setdefault("ratings", {})["rtCritics"] = int(rt)
            changed = True
        if changed:
            curated_refreshed += 1

    print(f"Fetching & vetting Movies across all eras (through {max_year})...")
    for idx, (flt, limit) in enumerate(movie_slices, 1):
        raw = fetch_jw_slice(flt, limit)
        added = 0
        for node in raw:
            maybe_update_curated(node)
            rec = passes_filters(node, existing_imdbs, existing_titles)
            if rec and rec["id"] not in seen_ids:
                seen_ids.add(rec["id"])
                if rec.get("iid"):
                    existing_imdbs.add(rec["iid"])
                extended.append(rec)
                added += 1
        print(f"  Movie slice {idx}/{len(movie_slices)}: fetched {len(raw)} -> kept +{added} (total ext={len(extended)})")

    print(f"\nFetching & vetting TV Shows across all eras (through {max_year})...")
    for idx, (flt, limit) in enumerate(tv_slices, 1):
        raw = fetch_jw_slice(flt, limit)
        added = 0
        for node in raw:
            maybe_update_curated(node)
            rec = passes_filters(node, existing_imdbs, existing_titles)
            if rec and rec["id"] not in seen_ids:
                seen_ids.add(rec["id"])
                if rec.get("iid"):
                    existing_imdbs.add(rec["iid"])
                extended.append(rec)
                added += 1
        print(f"  TV slice {idx}/{len(tv_slices)}: fetched {len(raw)} -> kept +{added} (total ext={len(extended)})")

    # Circuit breaker: refuse to overwrite if JustWatch returned far fewer titles than expected
    if len(extended) < 1800:
        raise RuntimeError(
            f"JustWatch returned only {len(extended)} fresh titles (< 1800 safety floor). "
            "Preserving existing catalogs untouched."
        )

    # Preserve previously vetted extended items not returned in this month's top-N slices
    preserved = 0
    for old_id, old_rec in prev_extended.items():
        if old_id in seen_ids:
            continue
        old_imdb = old_rec.get("iid")
        if old_imdb and old_imdb in existing_imdbs:
            continue
        seen_ids.add(old_id)
        if old_imdb:
            existing_imdbs.add(old_imdb)
        extended.append(old_rec)
        preserved += 1

    # Sort by quality * popularity so top titles appear cleanly
    extended.sort(key=lambda r: (r["im"] * 2.0 + min(3.0, r["iv"] / 150000.0)), reverse=True)

    movies_ext = [x for x in extended if x["t"] == 0]
    tv_ext = [x for x in extended if x["t"] == 1]

    def prof_counts(lst):
        return (
            sum(1 for x in lst if "me" in x["p"]),
            sum(1 for x in lst if "jess" in x["p"]),
            sum(1 for x in lst if "parents" in x["p"]),
        )

    print("\n=== EXTENDED CATALOG SUMMARY ===")
    print(f"Extended Movies: {len(movies_ext)} | me/jess/parents = {prof_counts(movies_ext)}")
    print(f"Extended TV:     {len(tv_ext)} | me/jess/parents = {prof_counts(tv_ext)}")
    print(f"Preserved legacy extended items: {preserved} | Curated streaming updates: {curated_refreshed}")
    print(f"COMBINED WITH {len(base_items)} CURATED: {len(base_items) + len(extended)} total titles!")

    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    if curated_refreshed > 0:
        base_cat["updatedAt"] = today
        _atomic_write_json("data/catalog.json", base_cat, compact=False)

    out_obj = {
        "version": 1,
        "updatedAt": today,
        "count": len(extended),
        "items": extended,
    }
    _atomic_write_json("data/catalog-extended.json", out_obj, compact=True)

    import gzip
    raw_bytes = os.path.getsize("data/catalog-extended.json")
    with open("data/catalog-extended.json", "rb") as f:
        gz_bytes = len(gzip.compress(f.read(), compresslevel=6))
    print(f"File size: {raw_bytes / 1024:.1f} KB raw | {gz_bytes / 1024:.1f} KB gzipped")


if __name__ == "__main__":
    main()
