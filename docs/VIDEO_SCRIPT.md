# Hidden Bash: 3-minute pitch script

Rules: the video must show a real person speaking. No AI voice or AI video. Keep it under 3:00.
Setup: your face in a corner (webcam overlay) and the screen recording full size. Use two browser windows with two
different wallets (two browser profiles) so you can show a real 2-player game. Prepare a room up to Lot 1 beforehand
so you don't wait on camera. Speed up long transaction waits in the edit.

---

### 0:00–0:15 · Hook (face to camera)

> "Onchain games have a problem: everything is public. If I bid in an auction on Ethereum, you can read my bid on the
> explorer before you place yours. So I built a party game where that's impossible. It's called Hidden Bash."

**Screen:** landing page.

### 0:15–0:35 · What it is

> "Two to six friends, two quick rounds, one winner. Every secret (your bids, your budget, even the bomb timer) is
> encrypted onchain with Zama's FHE. The contract plays referee without ever seeing any of it."

**Screen:** scroll over the three rule cards, then create a room and show the second player joining.

### 0:35–1:20 · Round 1: Sealed Snatch

> "Round one is Sealed Snatch. Three prizes: 30, 50 and 80 points. You get 100 chips for all three, and that budget
> is secret. Watch: I'll peek at my chips. Only I can decrypt this."

**Screen:** click "Peek at my secret chips", sign, show 100.

> "I seal a bid of 40. It's encrypted right here in my browser before it's sent."

**Screen:** seal the bid. Switch to window 2 and seal a bid of 25.

> "Now the contract compares the bids while they're still encrypted, finds the highest, charges the winner, and only
> reveals who won. Not the amounts."

**Screen:** reveal and the toast "… snatched The Golden Spoon". Open the transaction on Etherscan and point at the
ciphertext handles: "This is all anyone can see."

> "And here's the strategy: I just spent chips, but nobody knows how many. Do I still have enough for the 80-point
> crown? You'll have to guess."

### 1:20–2:15 · Round 2: Hot Potato

> "Round two: Hot Potato. The leader starts holding it. It has a hidden fuse of one to eight throws, rolled with
> onchain FHE randomness. Nobody can see it. Not me, not my friends, not even me as the person who deployed the
> contract."

**Screen:** potato circle. Throw to player 2. Show "Checking the fuse…" then "Phew, safe".

> "After every throw, the contract checks under encryption whether the fuse ran out, and only the yes or no is
> decrypted, with a proof the contract verifies."

**Screen:** throw back and forth until it explodes. Show the 💥 end screen.

> "Boom. Minus forty for whoever's holding it, plus twenty for the thrower."

### 2:15–2:40 · Why FHE (face to camera)

> "On a normal chain this game can't exist. Public bids mean the last bidder always wins by one. A public fuse means
> nobody ever gets caught. Commit-reveal doesn't save you either: the losers just refuse to reveal. With FHE the
> contract works on the encrypted values directly."

**Screen:** click "Verify the fuse": "The fuse was 3. ✅ It matches."

> "And it's provably fair: after the bang, the fuse is revealed so anyone can check it was fixed from the start."

### 2:40–3:00 · Close

> "Hidden Bash: built on the Zama Protocol, live on Sepolia, fifteen tests, open source. Grab a friend and come play.
> Links are below. Thanks!"

**Screen:** GitHub README with the contract address, then the landing page.
