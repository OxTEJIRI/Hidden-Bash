# 🥔 Hidden Bash

**A party game nobody can peek at.** 2–6 friends, two quick rounds, one winner, and every secret stays encrypted
onchain with the [Zama Protocol](https://docs.zama.org/protocol). The blockchain referees the whole game without ever
seeing a bid, a budget or the fuse.

Built for the Zama Developer Program Mainnet Season 5: Confidential Gaming.

- **Contract (Sepolia):**
  [`0x7923B4eEf763b74271c5Ca94dF15eE48B4808e71`](https://sepolia.etherscan.io/address/0x7923B4eEf763b74271c5Ca94dF15eE48B4808e71)
- **Play:** `TODO: paste frontend URL after deploy`
- **Video:** `TODO`

---

## How it plays

### Round 1 · Sealed Snatch 🔨

Three prizes go up one after another, worth **30, 50 and 80 points**. Each player gets a secret budget of **100 chips**
for all three lots.

1. Everyone seals a bid. Bids are encrypted in the browser before they leave your device.
2. When the last bid is in (or the timer runs out), the contract finds the highest bid **while it is still
   encrypted**. The winner pays their bid from their secret budget.
3. Only the **winner's seat number** is decrypted. Nobody ever learns what anyone bid or how many chips they have left.

The fun is the bluffing: did the player who won the Golden Spoon blow their whole budget, or do they still have enough
to take the 80-point Mystery Crown?

### Round 2 · Hot Potato 🥔

The current leader starts holding a potato with a **hidden fuse of 1–8 passes**, rolled onchain with FHE randomness.

- The holder throws it to anyone. After every throw the contract checks, under encryption, whether that throw burned
  the fuse. Only the yes or no answer is decrypted.
- 💥 If it blows on you, **−40**. Whoever threw it gets **+20**. So who you throw at matters.
- Sit on it past the timer and it blows on you anyway.
- After the bang the fuse is made public, so anyone can check it was fixed from the very first throw.

Highest total score wins the party.

## Why this game can't exist on a transparent chain

| Secret              | If it were public…                                                                               |
| ------------------- | ------------------------------------------------------------------------------------------------ |
| Sealed bids         | The last bidder sees every bid on the explorer and wins every lot by +1. The auction is dead.    |
| Remaining chips     | Everyone knows who is broke, so there's no bluffing and no strategy across the three lots.        |
| Hot Potato fuse     | Players read the fuse and simply never throw to themselves on the fatal pass. There's no tension. |

Commit-reveal schemes can hide bids, but they need every player to come back and reveal, which lets a loser stall the
game by refusing. They also cannot compute "who has the highest bid" without revealing every bid. With FHE, the
contract computes the winner directly on ciphertexts and nobody has to reveal anything.

## Confidentiality design

| Value                         | Type      | Who can decrypt                    | When                                        |
| ----------------------------- | --------- | ---------------------------------- | ------------------------------------------- |
| Your chips                    | `euint32` | Only you (ACL `FHE.allow`)         | Any time, via a signed user-decrypt request |
| Your bid                      | `euint32` | Only you                           | Any time                                    |
| Lot winner index              | `euint8`  | Everyone (`makePubliclyDecryptable`) | After the lot closes                      |
| Potato fuse                   | `euint8`  | Nobody, then everyone              | Only after the explosion                    |
| "Did this throw explode?"     | `ebool`   | Everyone                           | After each throw                            |

Key FHE operations (all in [`contracts/HiddenBash.sol`](contracts/HiddenBash.sol)):

- **Bid capping:** `FHE.min(bid, chips)`. A bid over budget is silently capped instead of reverting, so a failed
  transaction can never leak your balance.
- **Encrypted argmax:** a loop of `FHE.gt` and `FHE.select` tracks the highest bid and its seat index without
  decrypting. Ties go to the lower seat. If every bid is zero, the winner is `255` (no winner).
- **Pay only if you win:** `FHE.select(FHE.eq(winnerIdx, i), chips - bid, chips)` for every seat, so losers' budgets
  get a fresh ciphertext too and nobody can tell who paid by watching handles.
- **Onchain randomness:** `FHE.randEuint8(8) + 1` for the fuse.
- **Proof-checked reveals:** results are decrypted by Zama's KMS through the relayer. The contract only accepts them
  with `FHE.checkSignatures(handles, abi.encode(value), proof)`, so nobody can forge a winner or an explosion.

## Fairness

- Randomness is generated onchain by the FHE coprocessor. No player, host or deployer can see or pick the fuse.
- Every result that changes the score is accepted only with a valid KMS decryption proof. A test checks that a forged
  winner is rejected.
- After the game the fuse is publicly decryptable. The end screen has a **Verify the fuse** button that decrypts it
  and checks it equals the number of throws.
- Timers stop griefing. Anyone can close a lot after the timer (missing bids count as 0) or blow up a stalling holder.
  The game always finishes.

## Game flow

```
Lobby ──startGame──▶ SnatchBidding ──last bid / closeLot──▶ SnatchRevealing ──revealLot(proof)──┐
                          ▲                                                                       │
                          └──────────────────────── lots 1, 2 ◀───────────────────────────────────┤
                                                                                         after lot 3
                                                                                                  ▼
Ended ◀──revealPass(true) / timeoutPotato── PotatoChecking ◀──passPotato── PotatoPassing ◀───────┘
                                                   └──revealPass(false)──▶ PotatoPassing
```

## Played end to end on Sepolia

[`scripts/playtest.ts`](scripts/playtest.ts) plays a full two-player game against the live contract using Zama's real
relayer and KMS. Room 1 result:

| Step                          | What happened                                                                                     | Tx                                                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Lot 1 sealed bids             | seat 0 bid 20, seat 1 bid 35 (both encrypted)                                                     | [bid](https://sepolia.etherscan.io/tx/0x3ce63f9d0fbbeee11787f13a69211ec0dc55b05793b05c67c16aafd0648218a1)         |
| Lot 1 reveal                  | winner seat 1, accepted with a KMS proof                                                          | [reveal](https://sepolia.etherscan.io/tx/0x637203568e641cfb72b0b74b0c39c0e187b49423fabd2b84c96fcf101a60f422)      |
| Lots 2 and 3                  | seat 0 wins lot 2 (50 vs 30), seat 1 wins lot 3 (40 vs 25)                                        | [lot 3 reveal](https://sepolia.etherscan.io/tx/0xb72bd9529c4ea1990025084a01e602235f0da488007adcf673505ce44cb98a4f) |
| Private chips                 | each player decrypts only their own remaining chips: 50 and 25                                    | user decryption, no tx                                                                                            |
| Hot Potato                    | four safe passes, then the fifth throw explodes                                                   | [boom](https://sepolia.etherscan.io/tx/0x15445135a1c2836ae16ef01a0d14bf6d5ed769f42abd59cf68a112f636fa537e)        |
| Fairness check                | fuse publicly decrypted after the game: **5**, equal to the 5 passes                              | public decryption                                                                                                 |

Final scores: seat 0 = 10 (50 − 40 for holding the potato), seat 1 = 130 (110 + 20 for the throw).

Run it yourself (needs `MNEMONIC` with Sepolia ETH on accounts #0 and #2):

```bash
npx hardhat run scripts/playtest.ts --network sepolia
```

## Project layout

```
contracts/HiddenBash.sol   the game
test/HiddenBash.ts         15 tests on the FHEVM mock (full game, ties, timeouts, forged proofs, ACL)
deploy/deploy.ts           hardhat-deploy script (PHASE_SECONDS env, default 120)
scripts/playtest.ts        full two-player game on Sepolia through the real relayer
frontend/                  Vite + React app using @zama-fhe/relayer-sdk
```

## Run it

Requirements: Node.js 20+.

```bash
npm install
npm run compile
npm test
```

### Deploy to Sepolia

Use a fresh wallet that holds only a little Sepolia ETH from a faucet, never your main wallet.

```bash
npx hardhat vars set MNEMONIC          # the 12 words of your deployer wallet; stored locally by Hardhat
npx hardhat vars set INFURA_API_KEY    # optional: without it a public Sepolia RPC is used
npm run deploy:sepolia
```

### Frontend

```bash
cd frontend
npm install
echo VITE_CONTRACT_ADDRESS=0xYourDeployedAddress > .env
npm run dev
```

Open http://localhost:5173, connect a Sepolia wallet, create a room and share the invite link. To play alone for
testing, use two browser profiles with different wallets.

## Built with

- [Zama FHEVM Solidity library](https://docs.zama.org/protocol/solidity-guides) (`@fhevm/solidity`)
- [Zama relayer SDK](https://www.npmjs.com/package/@zama-fhe/relayer-sdk) for browser encryption and decryption
- Started from the official [fhevm-hardhat-template](https://github.com/zama-ai/fhevm-hardhat-template)
  (BSD-3-Clause-Clear)

## License

BSD-3-Clause-Clear. See [LICENSE](LICENSE).
