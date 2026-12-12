import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { ethers, fhevm } from "hardhat";
import { expect } from "chai";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { HiddenBash, HiddenBash__factory } from "../types";

const PHASE_SECONDS = 60;
const NO_WINNER = 255;
enum Phase {
  Lobby,
  SnatchBidding,
  SnatchRevealing,
  PotatoPassing,
  PotatoChecking,
  Ended,
}

describe("HiddenBash", function () {
  let s: HardhatEthersSigner[];
  let game: HiddenBash;
  let addr: string;

  before(async function () {
    s = await ethers.getSigners();
  });

  beforeEach(async function () {
    if (!fhevm.isMock) {
      console.warn("This test suite only runs against the FHEVM mock");
      this.skip();
    }
    const factory = (await ethers.getContractFactory("HiddenBash")) as HiddenBash__factory;
    game = (await factory.deploy(PHASE_SECONDS)) as HiddenBash;
    addr = await game.getAddress();
  });

  // ---------------------------------------------------------------- helpers
  async function room(players: number): Promise<bigint> {
    await (await game.connect(s[0]).createRoom()).wait();
    const id = await game.roomCount();
    for (let i = 1; i < players; i++) await (await game.connect(s[i]).joinRoom(id)).wait();
    return id;
  }

  async function bid(id: bigint, seat: number, amount: number) {
    const enc = await fhevm.createEncryptedInput(addr, s[seat].address).add32(amount).encrypt();
    await (await game.connect(s[seat]).placeBid(id, enc.handles[0], enc.inputProof)).wait();
  }

  async function myChips(id: bigint, seat: number): Promise<bigint> {
    const h = await game.chipsOf(id, seat);
    return fhevm.userDecryptEuint(FhevmType.euint32, h, addr, s[seat]);
  }

  async function revealLot(id: bigint): Promise<number> {
    const h = await game.winnerHandle(id);
    const res = await fhevm.publicDecrypt([h]);
    const winner = Number(res.clearValues[h]);
    await (await game.revealLot(id, winner, res.decryptionProof)).wait();
    return winner;
  }

  async function revealPass(id: bigint): Promise<boolean> {
    const h = await game.boomHandle(id);
    const res = await fhevm.publicDecrypt([h]);
    const boom = Boolean(res.clearValues[h]);
    await (await game.revealPass(id, boom, res.decryptionProof)).wait();
    return boom;
  }

  async function wait(seconds: number) {
    await ethers.provider.send("evm_increaseTime", [seconds]);
    await ethers.provider.send("evm_mine", []);
  }

  async function scores(id: bigint): Promise<number[]> {
    return (await game.getRoom(id)).scores.map(Number);
  }

  // ---------------------------------------------------------------- lobby
  describe("lobby", function () {
    it("creates a room, seats players and starts", async function () {
      const id = await room(3);
      const r = await game.getRoom(id);
      expect(r.players).to.deep.eq([s[0].address, s[1].address, s[2].address]);
      expect(r.phase).to.eq(Phase.Lobby);

      await (await game.connect(s[0]).startGame(id)).wait();
      expect((await game.getRoom(id)).phase).to.eq(Phase.SnatchBidding);
    });

    it("rejects double joins, non-host starts and solo games", async function () {
      const id = await room(1);
      await expect(game.connect(s[0]).joinRoom(id)).to.be.revertedWithCustomError(game, "AlreadyJoined");
      await expect(game.connect(s[0]).startGame(id)).to.be.revertedWithCustomError(game, "NotEnoughPlayers");
      await (await game.connect(s[1]).joinRoom(id)).wait();
      await expect(game.connect(s[1]).startGame(id)).to.be.revertedWithCustomError(game, "NotHost");
    });

    it("caps rooms at 6 players and closes joining once started", async function () {
      const id = await room(6);
      await expect(game.connect(s[6]).joinRoom(id)).to.be.revertedWithCustomError(game, "RoomFull");
      const id2 = await room(2);
      await (await game.connect(s[0]).startGame(id2)).wait();
      await expect(game.connect(s[2]).joinRoom(id2)).to.be.revertedWithCustomError(game, "WrongPhase");
    });
  });

  // ---------------------------------------------------------------- sealed snatch
  describe("Sealed Snatch", function () {
    it("gives every player a budget of 100 that becomes secret once they spend", async function () {
      const id = await room(2);
      await (await game.connect(s[0]).startGame(id)).wait();
      // the starting 100 is public knowledge, so every seat shares one trivially encrypted handle
      expect(await myChips(id, 0)).to.eq(100n);
      expect(await myChips(id, 1)).to.eq(100n);
      await bid(id, 0, 37);
      await bid(id, 1, 12);
      await revealLot(id);
      expect(await myChips(id, 0)).to.eq(63n);
      // player 1 cannot decrypt player 0's remaining chips
      const h = await game.chipsOf(id, 0);
      let failed = false;
      try {
        await fhevm.userDecryptEuint(FhevmType.euint32, h, addr, s[1]);
      } catch {
        failed = true;
      }
      expect(failed).to.eq(true);
    });

    it("highest sealed bid wins, pays from its secret budget, and nothing else leaks", async function () {
      const id = await room(3);
      await (await game.connect(s[0]).startGame(id)).wait();
      await bid(id, 0, 10);
      await bid(id, 1, 25);
      await bid(id, 2, 5); // last bid closes the lot automatically
      expect((await game.getRoom(id)).phase).to.eq(Phase.SnatchRevealing);

      expect(await revealLot(id)).to.eq(1);
      expect(await scores(id)).to.deep.eq([0, 30, 0]);
      expect(await myChips(id, 0)).to.eq(100n);
      expect(await myChips(id, 1)).to.eq(75n);
      expect(await myChips(id, 2)).to.eq(100n);
      expect((await game.getRoom(id)).lot).to.eq(1);
    });

    it("caps an over-budget bid at the player's remaining chips", async function () {
      const id = await room(2);
      await (await game.connect(s[0]).startGame(id)).wait();
      await bid(id, 0, 1000);
      await bid(id, 1, 99);
      expect(await revealLot(id)).to.eq(0); // 1000 capped to 100, still beats 99
      expect(await myChips(id, 0)).to.eq(0n);
      const myBid = await fhevm.userDecryptEuint(FhevmType.euint32, await game.bidOf(id, 0), addr, s[0]);
      expect(myBid).to.eq(100n);
    });

    it("breaks ties in favour of the lower seat", async function () {
      const id = await room(3);
      await (await game.connect(s[0]).startGame(id)).wait();
      await bid(id, 0, 5);
      await bid(id, 1, 40);
      await bid(id, 2, 40);
      expect(await revealLot(id)).to.eq(1);
    });

    it("lets anyone close a lot after the timer; missing bids count as zero", async function () {
      const id = await room(3);
      await (await game.connect(s[0]).startGame(id)).wait();
      await bid(id, 2, 7);
      await expect(game.connect(s[5]).closeLot(id)).to.be.revertedWithCustomError(game, "TooEarly");
      await wait(PHASE_SECONDS + 1);
      await (await game.connect(s[5]).closeLot(id)).wait();
      expect(await revealLot(id)).to.eq(2);
    });

    it("awards nothing when nobody bids", async function () {
      const id = await room(2);
      await (await game.connect(s[0]).startGame(id)).wait();
      await wait(PHASE_SECONDS + 1);
      await (await game.closeLot(id)).wait();
      expect(await revealLot(id)).to.eq(NO_WINNER);
      expect(await scores(id)).to.deep.eq([0, 0]);
    });

    it("rejects a forged winner", async function () {
      const id = await room(2);
      await (await game.connect(s[0]).startGame(id)).wait();
      await bid(id, 0, 10);
      await bid(id, 1, 20);
      const h = await game.winnerHandle(id);
      const res = await fhevm.publicDecrypt([h]);
      await expect(game.revealLot(id, 0, res.decryptionProof)).to.be.reverted;
    });

    it("blocks double bids and outsiders", async function () {
      const id = await room(2);
      await (await game.connect(s[0]).startGame(id)).wait();
      await bid(id, 0, 10);
      const enc = await fhevm.createEncryptedInput(addr, s[0].address).add32(5).encrypt();
      await expect(game.connect(s[0]).placeBid(id, enc.handles[0], enc.inputProof)).to.be.revertedWithCustomError(
        game,
        "AlreadyBid",
      );
      const enc3 = await fhevm.createEncryptedInput(addr, s[3].address).add32(5).encrypt();
      await expect(game.connect(s[3]).placeBid(id, enc3.handles[0], enc3.inputProof)).to.be.revertedWithCustomError(
        game,
        "NotInRoom",
      );
    });
  });

  // ---------------------------------------------------------------- hot potato
  async function playSnatch(id: bigint, bids: number[][]) {
    for (const lot of bids) {
      for (let i = 0; i < lot.length; i++) await bid(id, i, lot[i]);
      await revealLot(id);
    }
  }

  describe("Hot Potato", function () {
    it("plays a full game: three lots, then the potato explodes at the hidden fuse", async function () {
      const id = await room(3);
      await (await game.connect(s[0]).startGame(id)).wait();
      // seat 0 wins 30, seat 1 wins 50, seat 2 wins 80
      await playSnatch(id, [
        [20, 10, 0],
        [0, 60, 30],
        [0, 0, 70],
      ]);
      let r = await game.getRoom(id);
      expect(r.phase).to.eq(Phase.PotatoPassing);
      expect(r.scores.map(Number)).to.deep.eq([30, 50, 80]);
      expect(r.holder).to.eq(2); // the leader starts holding it

      let boom = false;
      let passes = 0;
      while (!boom) {
        r = await game.getRoom(id);
        const holder = Number(r.holder);
        const to = (holder + 1) % 3;
        await (await game.connect(s[holder]).passPotato(id, to)).wait();
        passes++;
        boom = await revealPass(id);
        expect(passes).to.be.lte(8);
      }

      r = await game.getRoom(id);
      expect(r.phase).to.eq(Phase.Ended);
      // the fuse is public after the explosion and matches the number of passes
      const fuse = await fhevm.publicDecryptEuint(FhevmType.euint8, await game.fuseHandle(id));
      expect(Number(fuse)).to.eq(passes);
      expect(Number(fuse)).to.be.gte(1).and.lte(8);

      const before = [30, 50, 80];
      const after = r.scores.map(Number);
      expect(after[Number(r.holder)]).to.eq(before[Number(r.holder)] - 40);
      expect(after[Number(r.thrower)]).to.eq(before[Number(r.thrower)] + 20);
    });

    it("keeps the fuse secret while the potato is live", async function () {
      const id = await room(2);
      await (await game.connect(s[0]).startGame(id)).wait();
      await playSnatch(id, [[1], [1], [1]].map((l) => [...l, 0]));
      const h = await game.fuseHandle(id);
      let failed = false;
      try {
        await fhevm.publicDecryptEuint(FhevmType.euint8, h);
      } catch {
        failed = true;
      }
      expect(failed).to.eq(true);
    });

    it("only the holder can pass, and not to themselves", async function () {
      const id = await room(3);
      await (await game.connect(s[0]).startGame(id)).wait();
      await playSnatch(id, [
        [5, 0, 0],
        [5, 0, 0],
        [5, 0, 0],
      ]);
      // seat 0 leads with 160, so it holds the potato
      await expect(game.connect(s[1]).passPotato(id, 2)).to.be.revertedWithCustomError(game, "NotHolder");
      await expect(game.connect(s[0]).passPotato(id, 0)).to.be.revertedWithCustomError(game, "BadTarget");
      await expect(game.connect(s[0]).passPotato(id, 3)).to.be.revertedWithCustomError(game, "BadTarget");
      await (await game.connect(s[0]).passPotato(id, 1)).wait();
      // no second pass before the explosion check is revealed
      await expect(game.connect(s[1]).passPotato(id, 2)).to.be.revertedWithCustomError(game, "WrongPhase");
    });

    it("blows up a holder who stalls past the timer", async function () {
      const id = await room(2);
      await (await game.connect(s[0]).startGame(id)).wait();
      await playSnatch(id, [
        [5, 0],
        [5, 0],
        [5, 0],
      ]);
      await expect(game.timeoutPotato(id)).to.be.revertedWithCustomError(game, "TooEarly");
      await wait(PHASE_SECONDS + 1);
      await (await game.connect(s[1]).timeoutPotato(id)).wait();
      const r = await game.getRoom(id);
      expect(r.phase).to.eq(Phase.Ended);
      expect(r.scores.map(Number)).to.deep.eq([160 - 40, 0]);
    });
  });
});
