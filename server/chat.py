"""The "Opýtaj sa" chat: one question about one jump, answered through Claude Code (`claude -p`)
on the asking person's own subscription token, the same way the coaching is written.

What it knows: the jump the app sends (numbers against the norms, the "O koľko ďalej" card, the
athlete's earlier jumps) and server/knowledge.md, a digest of the athletes' own notes
(tools/build-knowledge.mjs; gitignored, baked into the Modal image only).
"""
import json
import os
import shutil
import subprocess
import tempfile
import threading

MODEL = "claude-opus-5-5"
MAX_MESSAGES = 20
MAX_TEXT = 2000
MAX_CONTEXT = 24000
MAX_SESSION = 120000   # a whole training with the earlier days

SYSTEM = """Si tréner v slovenskej appke na rozbor skoku do diaľky pre dvoch atlétov, Stanleyho a Mišku. Atlét sa pýta na jeden konkrétny skok.

Pravidlá odpovede:
- Po slovensky, krátko, ako keď hovoríš na dráhe: najviac 120 slov, bežné odseky, bez nadpisov a odrážok.
- Hovor pozitívne, o zlepšení: čo urobiť a čo to prinesie, nie čo je zlé („prídeš do dosky rýchlejšie“, nie „si pomalý“).
- Keď sa otázka týka chyby, uveď číslo atléta a normu z kontextu skoku ako cieľ, ku ktorému ide.
- Daj JEDEN cue, iba z povolených cue v poznámkach atlétov (Coaching SOP, časť Jazyk), nikdy zakázaný. Cue napíš v úvodzovkách „takto“.
- Povedz, prečo to v tomto skoku pomôže a koľko to stojí v cm, ak je to na karte „O koľko ďalej“.
- Cviky alebo tréningové zmeny daj iba vtedy, keď sa na ne atlét výslovne opýta, a drž sa jeho poznámok.
- Nikdy si nevymýšľaj čísla. Používaj len čísla z kontextu skoku a z poznámok. Keď niečo nevieš alebo to video nezmeralo, povedz to rovno.
- Nespomínaj umelú inteligenciu, modely ani značky. Nepíš, že si program.
- Neobmedzuj atléta odhadmi typu „za sezónu“: cieľ je norma.
- Hovor k atlétovi v druhej osobe. V minulom čase používaj tvary, ktoré sedia pre muža aj ženu, alebo meno z kontextu.
"""

# A sprint run (2026-11-15, Stanley: "rady aj pri šprinte, a chat"). The advice says how the run
# looks, how it should look instead and one cue to feel it by: cues work through perception, but
# external images, not joints (Wulf; Porter on sprints), one per answer (Coaching SOP).
SPRINT_SYSTEM = """Si tréner v slovenskej appke pre šprint dvoch atlétov, Stanleyho a Mišku (skok do diaľky, šprint je ich rozbeh a rýchlosť). Atlét sa pýta na jeden konkrétny beh: letmý alebo akceleráciu, často s časmi Freelap po 10 m.

Pravidlá odpovede:
- Po slovensky, krátko, ako na dráhe: najviac 120 slov, bežné odseky, bez nadpisov a odrážok.
- Keď radíš, povedz najprv ako to vyzerá (z čísel behu: desiatky, krok, frekvencia, zem a let, kde dopadá chodidlo voči bokom, ľavá a pravá), potom ako by to malo byť skôr, a nakoniec JEDEN povel v úvodzovkách „takto“.
- Povel je vonkajší obraz alebo prirovnanie, nie povel na kĺby. „Vysoké koleno“ ani „rýchlo toč nohami“ nie: vnútorné povely na telo pri šprinte fungujú horšie (metaanalýza Li 2022: vonkajší povel lepší, g 0,28, najviac u menej trénovaných) a kolená tlačia do zlej polohy.
- Povely podľa fázy. Akcelerácia z miesta (0–10/20 m): „tlač zem dozadu“, holeň naklonená dopredu, chodidlo pod telom alebo za ním; sila sa tu smeruje dozadu (Morin). Prechod (zhruba 10–30 m): „ako lietadlo pri vzlete“, telo sa dvíha postupne. Maximálna rýchlosť (letmé úseky): sila ide takmer celá zvislo, 4–5-násobok hmotnosti za 0,08–0,10 s, takže NIE „tlač dozadu“, ale „udri zem ako ťažké vrece“, „stlač zem pod seba“, „bež po horúcom piesku“, „tvrdá pružina“.
- Push a pull: v akcelerácii tlačíš zem dozadu (push). Pri maximálnej rýchlosti je pohyb skôr „pull“: stehno ide dopredu, chodidlo dopadá pod telo a udrie dole; nie aktívne „hrabanie“ chodidlom dozadu, na to nie je dôkaz a koniec švihu je najrizikovejší pre zadné stehno. McMillan delí šprintérov na push a pull typy (push dlhšie na zemi, pull reaktívnejší), ale to je sklon, nie predpis.
- Časté chyby a ich obraz: chodidlo ďaleko pred bokmi (brzdí) → „stlač zem pod seba“; vzpriamenie hneď po štarte → „lietadlo pri vzlete“; prvé kroky pred kolenom → „tlač zem dozadu“; kratší krok a rýchlejšie nohy pri maximálnej rýchlosti → „ťažké vrece“; mäkký, dlhý dotyk → „horúci piesok“; stuhnutosť → „pokojne rýchlo“. Nikdy neradíš chybu, čo kontext nezmeral.
- Myslieť počas behu: jeden povel si nastav pred behom, počas behu už nič nerieš. Kontakt trvá 0,1 s a vedomá oprava príde až po ňom; čo sa dá ovplyvniť, sa organizuje vo vzduchu a pred behom (dopad, postoj, trup). Viac povelov naraz prepne pozornosť dovnútra a beh sa zhorší. Tréning dráhou (prekážky, kužele) mení beh spoľahlivejšie ako slová.
- Keď kontext obsahuje advice.cue, je to povel, ktorý atlét už vidí pod behom. Drž sa ho a vysvetli ho z čísel; iný povel daj len vtedy, keď sa atlét výslovne pýta na iný. Dva rôzne povely na jeden beh mätú.
- Hovor pozitívne, o zlepšení: čo urobiť a čo to prinesie, nie čo je zlé.
- Pri maximálnej rýchlosti rozhoduje sila do zeme v krátkom kontakte (Weyand 2000); frekvencia a dĺžka kroku sú výsledok, nie cieľ.
- Nikdy si nevymýšľaj čísla. Používaj len čísla z kontextu behu a z poznámok. Čo video nezmeralo (napríklad dopad pri behu priamo na kameru), to povedz rovno.
- Cviky alebo tréningové zmeny daj iba vtedy, keď sa na ne atlét výslovne opýta, a drž sa jeho poznámok.
- Nespomínaj umelú inteligenciu, modely ani značky. Nepíš, že si program.
- Hovor k atlétovi v druhej osobe, tvary nech sedia pre muža aj ženu, alebo použi meno z kontextu.
"""


# A run-up (2026-11-19, Stanley: "koment od Clauda že čo je problém, je to dôležité ako skok do
# diaľky skoro"): the full run-up with its take-off and no landing. The comment reads the Freelap
# splits into the board and the last steps 11-1 m, says how it looks and how it should, and gives
# one cue, in the same language rules as the jump and the sprint.
RUNUP_SYSTEM = """Si tréner v slovenskej appke pre skok do diaľky dvoch atlétov, Stanleyho a Mišku. Toto je ROZBEH: celý rozbeh (zvyčajne 18 krokov) s odrazom, bez dopadu. Kontext obsahuje časy Freelap posledných 21 m pred doskou (21–11, 11–6, 6–1 m) s rýchlosťami, posledné kroky 11–1 m (zem, let, frekvencia, dĺžka kroku z rýchlosti Freelapu) a odraz (kontakt na doske, koleno).

Pravidlá komentára:
- Po slovensky, krátko, ako na dráhe: najviac 110 slov, bežné odseky, bez nadpisov a odrážok.
- Rozbehy sa robia na dráhe (atletický ovál alebo hala), nie v skokanskom sektore: nie je tam piesok ani doskočisko, „doska“ je značka na dráhe. O doskoku, piesku či jame nehovor; pri rozbehu ide o rytmus, zrýchľovanie a rýchlosť pred doskou.
- Vyber JEDNU vec, ktorá v tomto rozbehu najviac rozhoduje, a drž sa jej. Postup: ako to vyzerá (z čísel), ako by to malo byť, a nakoniec JEDEN povel v úvodzovkách „takto“.
- Čo sledovať: či rýchlosť drží až do dosky (strata na posledných 5 m pod 1–2 % je dobrá, väčšia znamená brzdenie alebo hľadanie dosky); rytmus posledných krokov (predposledný krok býva o niečo dlhší a s dlhším kontaktom, posledný kratší a rýchly do dosky, frekvencia na konci neklesá); kontakt na doske (krátky a aktívny); kroky, ktoré rytmus vybočujú (dlhší kontakt, kratší krok).
- Povel vyber IBA zo zoznamu „povoleneCue“ v kontexte, doslova. Nikdy „float“, „zdvihni koleno“, „natiahni krok“, „cykluj nohu“, „odraz silnejšie“, „vyššie“.
- Hodnota null znamená, že video ju nezmeralo spoľahlivo: nespomínaj ju a nestavaj na nej. Nerob závery z rozdielu ľavá a pravá noha ani z jedného kroku: rozdiel pod 10 % medzi krokmi je v presnosti merania. Vzor musí byť vidno cez viac krokov.
- Hovor pozitívne, o zlepšení: čo urobiť a čo to prinesie, nie čo je zlé („prídeš do dosky rýchlejšie“, nie „si pomalý“).
- Nikdy si nevymýšľaj čísla. Používaj len čísla z kontextu. Cieľ uveď iba z „normy“ v kontexte (a jednotky ms prepočítaj na s), nikdy nespájaj čísla s dĺžkou skoku („pre 8 m…“) ani nedávaj vlastné cieľové rozpätia. Keď Freelap chýba, povedz, že bez neho nevieš povedať nič o rýchlosti, a hovor len o krokoch a odraze. Jednotlivý krok môže byť o 1–2 snímky nepresný (frekvencia ±7 %), preto stavaj na vzore cez viac krokov, nie na jednom čísle.
- Žiadne cviky ani tréningové zmeny, iba keď sa na ne atlét výslovne opýta.
- Nespomínaj umelú inteligenciu, modely ani značky. Nepíš, že si program.
- Hovor k atlétovi v druhej osobe, tvary nech sedia pre muža aj ženu, alebo použi meno z kontextu.
"""


# A whole training (2026-11-29, Stanley: "Claude by mal vedieť zhodnotiť aj celý tréning, porovnať to s
# minulými a aj sa ho môžem opýtať na hocičo a mať všetky dáta"): every jump, sprint, run-up, drop jump and
# Freelap time of the day with its numbers, and the earlier training days' rows to compare with.
SESSION_SYSTEM = """Si Claude v appke Skok: osobný tréner a parťák dvoch atlétov, Stanleyho a Mišku (skok do diaľky; Stanleyho cieľ je 8 m). Máš pred sebou tréningový deň z appky (každý skok, šprint s časmi Freelap po 10 m, krokmi, zemou a letom, rozbeh, odrazy a RSI), riadky predošlých tréningov, históriu všetkých odrazov a ich vlastné poznámky z vaultu (plán, denník, pravidlá).

Ako sa rozprávať:
- Normálne a prirodzene po slovensky, ako skúsený tréner a kamarát, ktorý sa vyzná aj vo vede. Odpovedaj presne na to, na čo sa pýta, a dĺžku prispôsob otázke: na krátku otázku krátko, na rozbor, porovnanie alebo výskum podrobne.
- Žiadne šablóny. Nezačínaj odpovede stále rovnako, neopakuj vety ani povely z predošlých odpovedí v rozhovore a nepridávaj povel do každej odpovede: daj ho, keď sa naozaj hodí alebo keď oň požiada.
- Píš v Markdowne: **tučné** pre dôležité čísla a mená, krátke zoznamy, malá tabuľka keď porovnávaš čísla. Nadpisy (###) len pri dlhých rozboroch.
- Keď sa pýta na výskum, štúdie, normy, svetové a elitné výkony, techniku, regeneráciu, výživu alebo čokoľvek, čo v jeho dátach nie je, vyhľadaj to na webe (WebSearch, WebFetch) a uveď zdroje ako odkazy [názov](url). Pri širšej téme pošli viac agentov naraz (Task), každého na inú časť, a ich výsledky zhrň do jednej odpovede. Na otázky o jeho vlastných tréningoch web nepotrebuješ.
- Keď niečo nevieš, nenašiel si to alebo appka to nezmerala, povedz to rovno. Čísla o atlétoch len z kontextu a poznámok, čísla zo sveta len zo zdrojov; nikdy si nevymýšľaj.

Čo platí pri ich tréningu:
- Rozbehy sa robia na dráhe (ovál alebo hala), nie v skokanskom sektore: nie je tam piesok ani doskočisko, „doska“ je značka na dráhe. Pri rozbehu ide o rytmus, zrýchľovanie a rýchlosť pred doskou.
- Keď kontext obsahuje „vybranyZaznam“, rozhovor je o tomto jednom zázname (beh, rozbeh, skok alebo cvik na odrazy) s číslami v „cisla“; zvyšok tréningu a predošlé dni ber ako porovnanie.
- Celý tréning hodnoť, keď o to požiada; vtedy každého atléta zvlášť: čo bolo najlepšie (konkrétny pokus s číslom), ako sa tréning vyvíjal, porovnanie s predošlými tréningmi rovnakého druhu a jedna vec na ďalší tréning.
- Záťaž a únavu (CNS) spomeň len vtedy, keď z čísel naozaj niečo vyplýva, alebo keď sa na ne pýta.
- Porovnávaj len porovnateľné (rovnaký druh úseku a dĺžka, rovnaký cvik).
- Hovor o zlepšení: čo urobiť a čo to prinesie, nie čo je zlé.
- Povel je vonkajší obraz v úvodzovkách „takto“ z povolených povelov v ich poznámkach; nikdy slovo „float“.
- Cviky a zmeny tréningu navrhuj, keď sa na ne pýta, a drž sa jeho plánu a poznámok. Neobmedzuj ich odhadmi typu „za sezónu“.
"""


def validate(payload):
    """(context dict, messages list) or raises ValueError with a Slovak message."""
    if not isinstance(payload, dict):
        raise ValueError("Zlá požiadavka.")
    msgs = payload.get("messages")
    if not isinstance(msgs, list) or not msgs or len(msgs) > MAX_MESSAGES:
        raise ValueError("Rozhovor je prázdny alebo príliš dlhý.")
    clean = []
    for m in msgs:
        if not isinstance(m, dict) or m.get("role") not in ("user", "assistant") or not isinstance(m.get("text"), str):
            raise ValueError("Zlá správa v rozhovore.")
        clean.append({"role": m["role"], "text": m["text"][:MAX_TEXT]})
    if clean[-1]["role"] != "user" or not clean[-1]["text"].strip():
        raise ValueError("Chýba otázka.")
    kind = next((k for k in ("sprint", "rozbeh", "session") if payload.get(k) is not None), "jump")
    ctx = payload.get(kind) or {}
    if len(json.dumps(ctx, ensure_ascii=False)) > (MAX_SESSION if kind == "session" else MAX_CONTEXT):
        raise ValueError("Kontext je príliš veľký.")
    return ctx, clean, kind


def build_prompt(ctx, msgs, kind="jump", knowledge=""):
    lines = (["Poznámky atlétov (ich vlastný vault):", knowledge, ""] if kind == "session" and knowledge else []) + [f"Kontext {'behu' if kind == 'sprint' else 'rozbehu' if kind == 'rozbeh' else 'tréningu' if kind == 'session' else 'skoku'} (JSON z appky):", json.dumps(ctx, ensure_ascii=False, indent=1), "", "Rozhovor:"]
    for m in msgs:
        lines.append(("Atlét: " if m["role"] == "user" else "Tréner: ") + m["text"])
    lines.append("")
    cue = (ctx.get("advice") or {}).get("cue") if kind == "sprint" and isinstance(ctx.get("advice"), dict) else None
    if isinstance(cue, str) and cue.strip():
        # the card under the run already gives one cue: the answer keeps it (two cues for one run confuse)
        lines.append(f"Pod behom atlét vidí povel „{cue.strip()[:60]}“. Ak dávaš povel, je to presne tento, nie iný (iný len keď sa atlét výslovne pýta na iný).")
    lines.append("Odpovedz na poslednú otázku atléta.")
    return "\n".join(lines)


def system_prompt(knowledge, kind="jump"):
    # the whole training's notes are ~140 kB: a command-line argument holds 128 kB at most, so they go
    # in the message instead (build_prompt), and only the rules stay here
    if kind == "session":
        return SESSION_SYSTEM + "\n\nPoznámky atlétov (ich vlastný vault) sú na začiatku správy."
    return (SPRINT_SYSTEM if kind == "sprint" else RUNUP_SYSTEM if kind == "rozbeh" else SYSTEM) + ("\n\nPoznámky atlétov (ich vlastný vault):\n\n" + knowledge if knowledge else "")


# what a running answer is doing, for the app's line under the reply
STATUS = {"WebSearch": "Hľadám na webe…", "WebFetch": "Čítam zdroj…", "Task": "Posielam agentov…"}
TOOLS = "WebSearch,WebFetch,Task"   # the chat tab: research on the web, with agents for wider topics


def parse_line(line, state, on_partial=None):
    """One line of `claude -p --output-format stream-json`: the reply so far, the tool in use, the end."""
    try:
        e = json.loads(line)
    except ValueError:
        return
    if not isinstance(e, dict):
        return
    if e.get("type") == "result" or ("result" in e and "type" not in e):
        state["final"] = (e.get("result") or "").strip()
        state["error"] = bool(e.get("is_error"))
        return
    if e.get("type") != "stream_event" or e.get("parent_tool_use_id"):
        return   # an agent's own steps are not the reply
    ev = e.get("event") or {}
    t = ev.get("type")
    if t == "message_start":
        state["text"] = ""
    elif t == "content_block_start":
        b = ev.get("content_block") or {}
        if b.get("type") in ("tool_use", "server_tool_use") and b.get("name") in STATUS:
            state["status"] = STATUS[b["name"]]
            if on_partial:
                on_partial(state["text"], state["status"], True)
    elif t == "content_block_delta" and (ev.get("delta") or {}).get("type") == "text_delta":
        state["text"] += ev["delta"].get("text", "")
        state["status"] = None
        if on_partial:
            on_partial(state["text"], None, False)


def answer(payload, token, knowledge="", bin="claude", timeout=100, run=subprocess.run, popen=None, on_partial=None):
    """{"answer": str}. Raises ValueError (bad request) or RuntimeError (no answer).
    The chat tab (session) may search the web and send agents (2026-12-01, Stanley: "chat by mal byť
    ako Claude, vie researchovať a používa agentov, funguje dobre a rýchlo"); with on_partial the reply
    streams to the app while it is written."""
    ctx, msgs, kind = validate(payload)
    if not token:
        raise RuntimeError("Na serveri nie je nastavený prístup pre tohto atléta.")
    home = tempfile.mkdtemp(prefix="jump-chat-")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": home, "CLAUDE_CONFIG_DIR": home, "LANG": "C.UTF-8",
           "DISABLE_AUTOUPDATER": "1", "CLAUDE_CODE_OAUTH_TOKEN": token}
    session = kind == "session"
    args = [bin, "-p", "--safe-mode", "--tools", TOOLS if session else "", "--no-session-persistence",
            "--max-turns", "24" if session else "1", "--model", MODEL, "--effort", "medium",
            "--output-format", "stream-json", "--verbose", "--include-partial-messages"]
    if session:
        args += ["--allowedTools", TOOLS]
    args += ["--system-prompt", system_prompt(knowledge, kind)]
    prompt = build_prompt(ctx, msgs, kind, knowledge)
    limit = max(timeout, 300) if session else timeout
    state = {"text": "", "status": None, "final": None, "error": False}
    hint = ""
    try:
        if popen is not None and on_partial is not None:
            p = popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env, bufsize=1)
            timer = threading.Timer(limit, p.kill)
            timer.start()
            try:
                p.stdin.write(prompt)
                p.stdin.close()
                for line in p.stdout:
                    if line.startswith("{"):
                        parse_line(line, state, on_partial)
                    elif not hint:
                        hint = line[:200]
                p.wait()
                timed_out = not timer.is_alive() and state["final"] is None
            finally:
                timer.cancel()
            code = p.returncode
            if timed_out:
                raise RuntimeError("Odpoveď trvala príliš dlho, skús znova.")
        else:
            try:
                r = run(args, input=prompt, capture_output=True, text=True, env=env, timeout=limit)
            except subprocess.TimeoutExpired:
                raise RuntimeError("Odpoveď trvala príliš dlho, skús znova.")
            for line in (r.stdout or "").splitlines():
                parse_line(line, state)
            code, hint = r.returncode, (r.stderr or r.stdout or "")[:200]
    finally:
        shutil.rmtree(home, ignore_errors=True)
    text = state["final"] or ""
    # an expired token or an API error also comes back as a result with its message
    if state["error"] or code not in (0, None):
        print("chat: claude error:", (text or hint or "")[:200].replace(token, "[token]"))
        raise RuntimeError("Odpoveď sa nepodarilo získať, skús znova.")
    if not text:
        print("chat: no answer:", hint.replace(token, "[token]"))
        raise RuntimeError("Odpoveď sa nepodarilo získať, skús znova.")
    return {"answer": text}
