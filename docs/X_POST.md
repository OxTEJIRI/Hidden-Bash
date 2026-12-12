# X post (pick one; fill in the links)

## Option A (single post)

Onchain games have one big problem: everything is public. 👀

So I built 🥔 Hidden Bash, a party game where your bids, your budget and the bomb timer stay encrypted onchain with
@zama FHE.

🔨 Sealed Snatch: sealed-bid auctions on a secret budget
🥔 Hot Potato: a fuse nobody can see

Play: [link]
Code: [link]

## Option B (thread)

1/ Onchain games have one big problem: everything is public. Every bid, every card, every roll is on the explorer.

So I built 🥔 Hidden Bash for the @zama Developer Program: a 2–6 player party game nobody can peek at. 🧵

2/ 🔨 Round 1, Sealed Snatch: 3 prizes, 100 secret chips each. The contract finds the highest bid while it's still
encrypted. Only the winner is revealed, never the amounts or how many chips you have left.

3/ 🥔 Round 2, Hot Potato: a fuse of 1–8 throws, rolled with onchain FHE randomness. Nobody can see it. Blow up on
someone and you score; get caught holding it and you lose 40.

4/ Fair by design: every result is accepted only with a KMS decryption proof, and after the bang the fuse is revealed
so anyone can verify it.

Live on Sepolia → [link]
Code → [link]
Video → [link]
