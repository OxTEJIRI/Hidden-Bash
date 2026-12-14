import { useCallback, useEffect, useRef, useState } from "react";
import { CONTRACT_ADDRESS, EXPLORER, Phase, RoomState, Wallet, connectWallet, readRoom, short } from "./chain";
import { decryptMine, encryptBid, getFhe, publicDecrypt } from "./fhe";

const AVATARS = ["🦊", "🐸", "🐼", "🐙", "🦄", "🐯"];
const COLORS = ["#FF5A4E", "#2EC4B6", "#7B5CFF", "#FFB020", "#FF7AC6", "#3D8BFF"];
const LOT_VALUES = [30, 50, 80];
const LOT_NAMES = ["The Golden Spoon", "The Disco Ball", "The Mystery Crown"];
const NO_WINNER = 255;

type Toast = { id: number; text: string };

export default function App() {
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [roomId, setRoomId] = useState<bigint | null>(() => {
    // tolerate sloppy links like "?room=2." or "?room=%232": keep only the leading digits
    const r = new URLSearchParams(location.search).get("room")?.match(/\d+/)?.[0];
    return r ? BigInt(r) : null;
  });
  const [room, setRoom] = useState<RoomState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const prev = useRef<RoomState | null>(null);

  const toast = useCallback((text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 6000);
  }, []);

  // run a wallet action with a busy label and friendly errors
  const act = useCallback(
    async (label: string, fn: () => Promise<unknown>) => {
      setBusy(label);
      setError("");
      try {
        await fn();
      } catch (e: any) {
        const msg = e?.shortMessage ?? e?.reason ?? e?.message ?? String(e);
        setError(msg.length > 220 ? msg.slice(0, 220) + "…" : msg);
      } finally {
        setBusy("");
      }
    },
    [],
  );

  const connect = () =>
    act("Connecting wallet…", async () => {
      const w = await connectWallet();
      setWallet(w);
      getFhe().catch(() => {}); // warm up the FHE WASM in the background
    });

  // poll the room
  useEffect(() => {
    if (!wallet || roomId === null) return;
    let alive = true;
    const tick = async () => {
      try {
        const r = await readRoom(wallet.game, roomId);
        if (!alive) return;
        if (r.host === "0x0000000000000000000000000000000000000000") {
          setError(`Room #${roomId} doesn't exist.`);
          return;
        }
        announce(prev.current, r, toast);
        prev.current = r;
        setRoom(r);
      } catch (e: any) {
        if (alive) setError(e?.shortMessage ?? e?.message ?? String(e));
      }
    };
    tick();
    const t = setInterval(tick, 3000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [wallet, roomId, toast]);

  const enterRoom = (id: bigint) => {
    prev.current = null;
    setRoom(null);
    setRoomId(id);
    history.replaceState(null, "", `?room=${id}`);
  };

  if (!CONTRACT_ADDRESS) {
    return (
      <Shell>
        <div className="card warn">
          <h2>Not deployed yet</h2>
          <p>
            Set <code>VITE_CONTRACT_ADDRESS</code> in <code>frontend/.env</code> to the deployed HiddenBash address,
            then restart <code>npm run dev</code>.
          </p>
        </div>
        <Landing />
      </Shell>
    );
  }

  if (!wallet) {
    return (
      <Shell>
        <Landing />
        <div className="center">
          <button className="btn big" onClick={connect} disabled={!!busy}>
            {busy || "Connect wallet to play"}
          </button>
          {error && <p className="error">{error}</p>}
          <p className="muted small">Sepolia testnet · free test ETH from any Sepolia faucet</p>
        </div>
      </Shell>
    );
  }

  const seat = room ? room.players.findIndex((p) => p.toLowerCase() === wallet.address.toLowerCase()) : -1;

  return (
    <Shell wallet={wallet.address}>
      {roomId === null ? (
        <Home wallet={wallet} act={act} busy={busy} onEnter={enterRoom} />
      ) : !room ? (
        <div className="card center">Loading room #{roomId.toString()}…</div>
      ) : (
        <Game wallet={wallet} roomId={roomId} room={room} seat={seat} act={act} busy={busy} toast={toast} />
      )}
      {error && (
        <p className="error" onClick={() => setError("")}>
          {error} <span className="muted">(tap to dismiss)</span>
        </p>
      )}
      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            {t.text}
          </div>
        ))}
      </div>
    </Shell>
  );
}

// turn state changes into party announcements
function announce(a: RoomState | null, b: RoomState, toast: (s: string) => void) {
  if (!a) return;
  const name = (i: number) => `${AVATARS[i]} ${short(b.players[i])}`;
  if (a.players.length < b.players.length) toast(`${name(b.players.length - 1)} joined the party`);
  if (a.phase === Phase.Lobby && b.phase === Phase.SnatchBidding) toast("🎉 Game on! Round 1: Sealed Snatch");
  if (a.phase === Phase.SnatchRevealing && b.phase !== Phase.SnatchRevealing) {
    const winner = b.scores.findIndex((s, i) => s > a.scores[i]);
    toast(
      winner >= 0
        ? `${name(winner)} snatched ${LOT_NAMES[a.lot]} for +${LOT_VALUES[a.lot]}!`
        : `Nobody bid on ${LOT_NAMES[a.lot]}`,
    );
  }
  if (a.phase !== Phase.PotatoPassing && b.phase === Phase.PotatoPassing && b.passCount === 0)
    toast(`🥔 Round 2: Hot Potato! The leader ${name(b.holder)} starts with it`);
  if (a.phase === Phase.PotatoChecking && b.phase === Phase.PotatoPassing) toast(`Phew… ${name(b.holder)} is safe for now`);
  if (a.phase !== Phase.Ended && b.phase === Phase.Ended) toast(`💥 BOOM! ${name(b.holder)} got blown up`);
}

// ---------------------------------------------------------------- layout

function Shell({ children, wallet }: { children: React.ReactNode; wallet?: string }) {
  return (
    <div className="shell">
      <header className="top">
        <a className="logo" href={location.pathname}>
          <span className="logo-mark">🥔</span> Hidden&nbsp;Bash
        </a>
        <span className="pill">Sepolia · FHE</span>
        {wallet && <span className="pill addr">{short(wallet)}</span>}
      </header>
      <main>{children}</main>
      <footer className="muted small">
        Built on the Zama Protocol. Bids, budgets and the fuse stay encrypted onchain.{" "}
        {CONTRACT_ADDRESS && (
          <a href={`${EXPLORER}/address/${CONTRACT_ADDRESS}`} target="_blank" rel="noreferrer">
            Contract ↗
          </a>
        )}
      </footer>
    </div>
  );
}

function Landing() {
  return (
    <section className="landing">
      <h1>
        A party game
        <br />
        <span className="hl">nobody can peek at.</span>
      </h1>
      <p className="lead">
        2–6 friends, two quick rounds, one winner. Every secret lives encrypted onchain, so the blockchain referees
        the game without ever seeing your hand.
      </p>
      <div className="rules">
        <div className="rule" style={{ ["--c" as any]: COLORS[0] }}>
          <div className="rule-emoji">🔨</div>
          <h3>Round 1 · Sealed Snatch</h3>
          <p>
            Three prizes, worth 30, 50 and 80 points. You have <b>100 secret chips</b> for all three. Seal a bid; the
            highest wins. Only the winner is revealed. Nobody ever sees a bid or how many chips you have left.
          </p>
        </div>
        <div className="rule" style={{ ["--c" as any]: COLORS[1] }}>
          <div className="rule-emoji">🥔</div>
          <h3>Round 2 · Hot Potato</h3>
          <p>
            The leader starts holding a potato with a <b>hidden fuse</b> of 1–8 passes, rolled onchain. Throw it to
            someone. If it blows on you, −40. The thrower gets +20. Sit on it too long and it blows anyway.
          </p>
        </div>
        <div className="rule" style={{ ["--c" as any]: COLORS[2] }}>
          <div className="rule-emoji">🔍</div>
          <h3>Provably fair</h3>
          <p>
            Winners and explosions come with a decryption proof the contract checks. After the bang, the fuse is
            revealed so anyone can verify it was fixed from the first throw.
          </p>
        </div>
      </div>
    </section>
  );
}

function Home({
  wallet,
  act,
  busy,
  onEnter,
}: {
  wallet: Wallet;
  act: (l: string, f: () => Promise<unknown>) => Promise<void>;
  busy: string;
  onEnter: (id: bigint) => void;
}) {
  const [code, setCode] = useState("");
  const create = () =>
    act("Creating room…", async () => {
      const tx = await wallet.game.createRoom();
      const rc = await tx.wait();
      const ev = rc.logs.map((l: any) => wallet.game.interface.parseLog(l)).find((e: any) => e?.name === "RoomCreated");
      onEnter(ev.args.roomId as bigint);
    });
  const join = () =>
    act("Joining room…", async () => {
      if (!/^\d+$/.test(code.trim())) throw new Error("Enter the room number, e.g. 2");
      const id = BigInt(code.trim());
      const [seated] = await wallet.game.seatOf(id, wallet.address);
      if (!seated) await (await wallet.game.joinRoom(id)).wait();
      onEnter(id);
    });
  return (
    <section className="home">
      <div className="card host">
        <h2>Throw a party</h2>
        <p className="muted">Create a room and send the link to 1–5 friends.</p>
        <button className="btn big" onClick={create} disabled={!!busy}>
          {busy === "Creating room…" ? busy : "Create room"}
        </button>
      </div>
      <div className="card">
        <h2>Join a party</h2>
        <p className="muted">Got a room number? Pop it in.</p>
        <div className="row">
          <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="Room #" />
          <button className="btn" onClick={join} disabled={!!busy || !code}>
            {busy === "Joining room…" ? busy : "Join"}
          </button>
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- game

type GameProps = {
  wallet: Wallet;
  roomId: bigint;
  room: RoomState;
  seat: number;
  act: (l: string, f: () => Promise<unknown>) => Promise<void>;
  busy: string;
  toast: (s: string) => void;
};

function Game(props: GameProps) {
  const { room, seat, roomId } = props;
  const link = `${location.origin}${location.pathname}?room=${roomId}`;
  return (
    <div className="game">
      <div className="game-head">
        <h2>
          Room #{roomId.toString()} <span className="phase">{phaseLabel(room)}</span>
        </h2>
        <button className="btn ghost small" onClick={() => navigator.clipboard.writeText(link)}>
          Copy invite link
        </button>
      </div>
      <div className="game-grid">
        <div className="stage">
          {room.phase === Phase.Lobby && <Lobby {...props} />}
          {(room.phase === Phase.SnatchBidding || room.phase === Phase.SnatchRevealing) && <Snatch {...props} />}
          {(room.phase === Phase.PotatoPassing || room.phase === Phase.PotatoChecking) && <Potato {...props} />}
          {room.phase === Phase.Ended && <Ended {...props} />}
        </div>
        <Scoreboard room={room} seat={seat} />
      </div>
    </div>
  );
}

function phaseLabel(r: RoomState) {
  switch (r.phase) {
    case Phase.Lobby:
      return "Lobby";
    case Phase.SnatchBidding:
    case Phase.SnatchRevealing:
      return `Sealed Snatch · Lot ${r.lot + 1}/3`;
    case Phase.PotatoPassing:
    case Phase.PotatoChecking:
      return "Hot Potato";
    default:
      return "Game over";
  }
}

function Scoreboard({ room, seat }: { room: RoomState; seat: number }) {
  const order = room.players.map((_, i) => i).sort((a, b) => room.scores[b] - room.scores[a]);
  return (
    <aside className="card scoreboard">
      <h3>Scoreboard</h3>
      <ol>
        {order.map((i) => (
          <li key={i} className={i === seat ? "me" : ""}>
            <span className="ava" style={{ background: COLORS[i] }}>
              {AVATARS[i]}
            </span>
            <span className="who">
              {short(room.players[i])}
              {i === seat && <b> (you)</b>}
              {room.players[i] === room.host && <span className="tag">host</span>}
            </span>
            <span className="pts">{room.scores[i]}</span>
          </li>
        ))}
      </ol>
    </aside>
  );
}

function useCountdown(deadline: number) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 500);
    return () => clearInterval(t);
  }, []);
  return Math.max(0, deadline - now);
}

function Lobby({ wallet, roomId, room, seat, act, busy }: GameProps) {
  const isHost = room.host.toLowerCase() === wallet.address.toLowerCase();
  const join = () => act("Joining…", async () => (await wallet.game.joinRoom(roomId)).wait());
  const start = () => act("Starting…", async () => (await wallet.game.startGame(roomId)).wait());
  return (
    <div className="card">
      <h3>Waiting for players ({room.players.length}/6)</h3>
      <div className="seats">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className={`seat ${room.players[i] ? "taken" : ""}`} style={{ ["--c" as any]: COLORS[i] }}>
            <span>{room.players[i] ? AVATARS[i] : "＋"}</span>
            <small>{room.players[i] ? short(room.players[i]) : "empty"}</small>
          </div>
        ))}
      </div>
      {seat < 0 && (
        <button className="btn big" onClick={join} disabled={!!busy || room.players.length >= 6}>
          {busy || "Join this party"}
        </button>
      )}
      {isHost && (
        <button className="btn big" onClick={start} disabled={!!busy || room.players.length < 2}>
          {busy || (room.players.length < 2 ? "Need at least 2 players" : "Start the game")}
        </button>
      )}
      {!isHost && seat >= 0 && <p className="muted">You're in! Waiting for the host to start…</p>}
    </div>
  );
}

function MyChips({ wallet, roomId, room, seat }: GameProps) {
  const [chips, setChips] = useState<bigint | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const lotKey = `${room.lot}-${room.phase}`;
  useEffect(() => setChips(null), [lotKey]);
  if (seat < 0) return null;
  const peek = async () => {
    setLoading(true);
    setErr("");
    try {
      const h = await wallet.game.chipsOf(roomId, seat);
      setChips(await decryptMine(await wallet.game.getAddress(), wallet.signer, h));
    } catch (e: any) {
      setErr(e?.shortMessage ?? e?.message ?? String(e));
    } finally {
      setLoading(false);
    }
  };
  return (
    <div className="chips">
      <span className="chip-stack">🪙</span>
      {chips === null ? (
        <button className="btn ghost small" onClick={peek} disabled={loading}>
          {loading ? "Decrypting…" : "Peek at my secret chips"}
        </button>
      ) : (
        <span>
          You have <b>{chips.toString()}</b> chips left. Only you can see this.
        </span>
      )}
      {err && <small className="error">{err}</small>}
    </div>
  );
}

function Snatch(props: GameProps) {
  const { wallet, roomId, room, seat, act, busy } = props;
  const [amount, setAmount] = useState(10);
  const left = useCountdown(room.deadline);
  const isHost = room.host.toLowerCase() === wallet.address.toLowerCase();
  const myBid = seat >= 0 && room.hasBid[seat];
  const revealing = room.phase === Phase.SnatchRevealing;

  const seal = () =>
    act("Encrypting your bid (~15s)…", async () => {
      const addr = await wallet.game.getAddress();
      const enc = await encryptBid(addr, wallet.address, amount);
      await (await wallet.game.placeBid(roomId, enc.handle, enc.inputProof)).wait();
    });
  const close = () => act("Closing the lot…", async () => (await wallet.game.closeLot(roomId)).wait());
  const reveal = useCallback(
    () =>
      act("Asking the KMS to reveal the winner…", async () => {
        const h = await wallet.game.winnerHandle(roomId);
        const { value, proof } = await publicDecrypt(h);
        await (await wallet.game.revealLot(roomId, Number(value), proof)).wait();
      }),
    [act, wallet, roomId],
  );

  // the host's client reveals automatically so nobody has to think about it
  const autoKey = useRef("");
  useEffect(() => {
    const key = `${roomId}-${room.lot}`;
    if (revealing && isHost && autoKey.current !== key && !busy) {
      autoKey.current = key;
      reveal();
    }
  }, [revealing, isHost, room.lot, roomId, busy, reveal]);

  return (
    <div className="card snatch">
      <div className="lots">
        {LOT_NAMES.map((n, i) => (
          <div key={i} className={`lot ${i === room.lot ? "now" : i < room.lot ? "done" : ""}`}>
            <span className="lot-emoji">{["🥄", "🪩", "👑"][i]}</span>
            <b>{n}</b>
            <span>{LOT_VALUES[i]} pts</span>
          </div>
        ))}
      </div>

      <MyChips {...props} />

      {revealing ? (
        <div className="reveal">
          <div className="spinner">🔓</div>
          <p>All bids are in. The contract found the highest bid without decrypting any of them.</p>
          <button className="btn" onClick={reveal} disabled={!!busy}>
            {busy || "Reveal the winner"}
          </button>
        </div>
      ) : (
        <>
          <div className="bidders">
            {room.players.map((p, i) => (
              <span key={p} className={`bidder ${room.hasBid[i] ? "in" : ""}`} style={{ ["--c" as any]: COLORS[i] }}>
                {AVATARS[i]} {room.hasBid[i] ? "🔒 sealed" : "thinking…"}
              </span>
            ))}
          </div>
          {seat >= 0 && !myBid && (
            <div className="bid-box">
              <label>
                Your sealed bid for <b>{LOT_NAMES[room.lot]}</b>
              </label>
              <div className="row">
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={amount}
                  onChange={(e) => setAmount(Number(e.target.value))}
                />
                <span className="bid-num">{amount}</span>
              </div>
              <button className="btn big" onClick={seal} disabled={!!busy}>
                {busy || `Seal bid of ${amount} 🔒`}
              </button>
              <small className="muted">
                Bids over your remaining chips are quietly capped, so a bid never gives your budget away.
              </small>
            </div>
          )}
          {myBid && <p className="muted center">Your bid is sealed. Waiting for the others…</p>}
          <p className="timer">
            {left > 0 ? (
              <>⏱ {left}s left to bid</>
            ) : (
              <button className="btn ghost" onClick={close} disabled={!!busy}>
                Time's up: close the lot (no bid = 0)
              </button>
            )}
          </p>
        </>
      )}
    </div>
  );
}

function Potato({ wallet, roomId, room, seat, act, busy }: GameProps) {
  const left = useCountdown(room.deadline);
  const checking = room.phase === Phase.PotatoChecking;
  const mine = seat === room.holder && !checking;
  const n = room.players.length;

  const pass = (to: number) =>
    act("Throwing…", async () => (await wallet.game.passPotato(roomId, to)).wait());
  const check = useCallback(
    () =>
      act("Checking the fuse…", async () => {
        const h = await wallet.game.boomHandle(roomId);
        const { value, proof } = await publicDecrypt(h);
        await (await wallet.game.revealPass(roomId, Boolean(value), proof)).wait();
      }),
    [act, wallet, roomId],
  );
  const timeout = () => act("Blowing it up…", async () => (await wallet.game.timeoutPotato(roomId)).wait());

  // the thrower's client checks the fuse automatically
  const autoKey = useRef(-1);
  useEffect(() => {
    if (checking && seat === room.thrower && autoKey.current !== room.passCount && !busy) {
      autoKey.current = room.passCount;
      check();
    }
  }, [checking, seat, room.thrower, room.passCount, busy, check]);

  return (
    <div className="card potato-stage">
      <p className="center">
        Passes so far: <b>{room.passCount}</b> · Fuse: <b className="secret">??? (encrypted)</b>
      </p>
      <div className="circle">
        {room.players.map((p, i) => {
          const angle = (i / n) * 2 * Math.PI - Math.PI / 2;
          const x = 50 + 38 * Math.cos(angle);
          const y = 50 + 38 * Math.sin(angle);
          const target = mine && i !== seat;
          return (
            <button
              key={p}
              className={`player ${i === room.holder ? "holding" : ""} ${target ? "target" : ""}`}
              style={{ left: `${x}%`, top: `${y}%`, ["--c" as any]: COLORS[i] }}
              onClick={() => target && pass(i)}
              disabled={!target || !!busy}
              title={target ? "Throw it here!" : short(p)}
            >
              <span className="ava big">{AVATARS[i]}</span>
              <small>{i === seat ? "you" : short(p)}</small>
            </button>
          );
        })}
        <div
          className={`spud ${checking ? "ticking" : "shake"}`}
          style={{
            left: `${50 + 22 * Math.cos((room.holder / n) * 2 * Math.PI - Math.PI / 2)}%`,
            top: `${50 + 22 * Math.sin((room.holder / n) * 2 * Math.PI - Math.PI / 2)}%`,
          }}
        >
          🥔
        </div>
      </div>
      {checking ? (
        <div className="center">
          <p>Did that throw burn the fuse? The contract checked under encryption. Asking for the answer…</p>
          <button className="btn" onClick={check} disabled={!!busy}>
            {busy || "Check the fuse"}
          </button>
        </div>
      ) : mine ? (
        <p className="center hot">🔥 It's in YOUR hands. Tap a player to throw it! ({left}s)</p>
      ) : (
        <p className="center muted">
          {AVATARS[room.holder]} is holding it… {left > 0 ? `${left}s before it blows on its own` : ""}
        </p>
      )}
      {!checking && left === 0 && (
        <div className="center">
          <button className="btn ghost" onClick={timeout} disabled={!!busy}>
            They stalled: blow it up 💥
          </button>
        </div>
      )}
    </div>
  );
}

function Ended({ wallet, roomId, room, seat }: GameProps) {
  const [fuse, setFuse] = useState<number | null>(null);
  const [err, setErr] = useState("");
  const top = Math.max(...room.scores);
  const winners = room.players.map((_, i) => i).filter((i) => room.scores[i] === top);
  const verify = async () => {
    setErr("");
    try {
      const h = await wallet.game.fuseHandle(roomId);
      const { value } = await publicDecrypt(h);
      setFuse(Number(value));
    } catch (e: any) {
      setErr(e?.shortMessage ?? e?.message ?? String(e));
    }
  };
  return (
    <div className="card ended">
      <div className="boom">💥</div>
      <h2>
        {winners.map((i) => AVATARS[i]).join(" ")} {winners.includes(seat) ? "You win!" : "wins the party!"}
      </h2>
      <p>
        The potato blew up on {AVATARS[room.holder]} after {room.passCount} pass{room.passCount === 1 ? "" : "es"}.
      </p>
      {fuse === null ? (
        <button className="btn" onClick={verify}>
          Verify the fuse 🔍
        </button>
      ) : (
        <p className={`verify ${fuse === room.passCount ? "ok" : "bad"}`}>
          The encrypted fuse was <b>{fuse}</b>.{" "}
          {fuse === room.passCount ? "✅ It matches. The game was fair." : "⚠️ Timed out before the fuse ran out."}
        </p>
      )}
      {err && <p className="error">{err}</p>}
      <a className="btn ghost" href={location.pathname}>
        Play again
      </a>
    </div>
  );
}
