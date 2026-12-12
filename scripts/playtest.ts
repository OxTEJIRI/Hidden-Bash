/**
 * End-to-end playtest on Sepolia: two players play a full game of Hidden Bash against the
 * deployed contract, using Zama's real relayer and KMS for encryption and decryption.
 *
 *   npx hardhat run scripts/playtest.ts --network sepolia
 *
 * Set ROOM=<id> to resume an existing room. The script reads the room's phase each step, so a
 * dropped connection just retries from wherever the game is.
 * Players are accounts #0 and #2 of the configured MNEMONIC. Both need a little Sepolia ETH.
 */
import { ethers, fhevm, deployments } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import type { HiddenBash } from "../types";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);
const BIDS = [
  [20, 35],
  [50, 30],
  [25, 40],
];
enum Phase {
  Lobby,
  SnatchBidding,
  SnatchRevealing,
  PotatoPassing,
  PotatoChecking,
  Ended,
}

async function main() {
  await fhevm.initializeCLIApi();
  const signers = await ethers.getSigners();
  const players = [signers[0], signers[2]];
  const { address } = await deployments.get("HiddenBash");
  const game = (await ethers.getContractAt("HiddenBash", address)) as unknown as HiddenBash;
  log("contract", address);

  const send = async (label: string, txp: Promise<any>) => {
    const tx = await txp;
    const rc = await tx.wait();
    log(`${label}: ${tx.hash} (gas ${rc.gasUsed})`);
    return rc;
  };
  const decrypt = async (h: string) => {
    const res = await fhevm.publicDecrypt([h]);
    return { value: res.clearValues[h as `0x${string}`], proof: res.decryptionProof };
  };

  let roomId: bigint;
  if (process.env.ROOM) {
    roomId = BigInt(process.env.ROOM);
    log("resuming room", roomId.toString());
  } else {
    const rc = await send("createRoom", game.connect(players[0]).createRoom());
    const ev = rc.logs.map((l: any) => game.interface.parseLog(l)).find((e: any) => e?.name === "RoomCreated");
    roomId = ev!.args.roomId;
    log("room", roomId.toString());
    await send("joinRoom", game.connect(players[1]).joinRoom(roomId));
  }

  let shownChips = false;
  for (let step = 0; step < 80; step++) {
    try {
      const room = await game.getRoom(roomId);
      const phase = Number(room.phase) as Phase;
      const lot = Number(room.lot);

      if (phase === Phase.Lobby) {
        await send("startGame", game.connect(players[0]).startGame(roomId));
      } else if (phase === Phase.SnatchBidding) {
        const seat = room.hasBid.findIndex((b) => !b);
        const amount = BIDS[lot][seat];
        const enc = await fhevm.createEncryptedInput(address, players[seat].address).add32(amount).encrypt();
        await send(
          `lot ${lot + 1} sealed bid from seat ${seat} (${amount})`,
          game.connect(players[seat]).placeBid(roomId, enc.handles[0], enc.inputProof),
        );
      } else if (phase === Phase.SnatchRevealing) {
        const { value, proof } = await decrypt(await game.winnerHandle(roomId));
        await send(`lot ${lot + 1} revealLot -> winner seat ${value}`, game.revealLot(roomId, Number(value), proof));
      } else if (phase === Phase.PotatoPassing) {
        if (!shownChips) {
          for (let i = 0; i < 2; i++) {
            const chips = await fhevm.userDecryptEuint(FhevmType.euint32, await game.chipsOf(roomId, i), address, players[i]);
            log(`seat ${i} privately decrypts own remaining chips: ${chips}`);
          }
          log("scores after Sealed Snatch", room.scores.map(Number), "| potato starts with seat", Number(room.holder));
          shownChips = true;
        }
        const holder = Number(room.holder);
        await send(`pass ${holder} -> ${1 - holder}`, game.connect(players[holder]).passPotato(roomId, 1 - holder));
      } else if (phase === Phase.PotatoChecking) {
        const { value, proof } = await decrypt(await game.boomHandle(roomId));
        await send(`revealPass -> ${value ? "BOOM" : "safe"}`, game.revealPass(roomId, Boolean(value), proof));
      } else {
        const fuse = await decrypt(await game.fuseHandle(roomId));
        log(
          "final scores",
          room.scores.map(Number),
          "| passes",
          Number(room.passCount),
          "| revealed fuse",
          Number(fuse.value),
        );
        log(`Room ${roomId} finished. Full game played on Sepolia.`);
        return;
      }
    } catch (e: any) {
      // network drops and "ciphertext not ready yet" both land here; re-read the room and retry
      log("  retrying after:", String(e?.shortMessage ?? e?.message ?? e).slice(0, 140));
      await sleep(8000);
    }
  }
  throw new Error("gave up after too many steps");
}

process.on("unhandledRejection", (e) => log("  unhandled (ignored):", String(e).slice(0, 140)));
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
