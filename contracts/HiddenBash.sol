// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint32, externalEuint32} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title Hidden Bash
/// @notice A 2-6 player party game where every round only works because its state stays encrypted.
///
///  Round 1, Sealed Snatch: three prize lots are auctioned with sealed bids. Every player has a
///  secret budget of 100 chips for the whole round. Bids and budgets are never revealed; only the
///  winner of each lot is. Nobody knows how many chips the others have left.
///
///  Round 2, Hot Potato: a potato with a hidden random fuse (1-8 passes) is passed around. The
///  player holding it when the fuse runs out loses points; whoever threw it gains points.
///  Nobody, not even the contract owner, can see the fuse.
contract HiddenBash is ZamaEthereumConfig {
    // ---------------------------------------------------------------- constants
    uint8 public constant MAX_PLAYERS = 6;
    uint8 public constant MIN_PLAYERS = 2;
    uint32 public constant STARTING_CHIPS = 100;
    uint8 public constant LOT_COUNT = 3;
    uint8 public constant NO_WINNER = 255;
    int32 public constant BOOM_PENALTY = -40;
    int32 public constant THROW_BONUS = 20;

    // ---------------------------------------------------------------- types
    enum Phase {
        Lobby,
        SnatchBidding, // players submit sealed bids for the current lot
        SnatchRevealing, // winner computed under FHE, waiting for public decryption
        PotatoPassing, // holder must pass
        PotatoChecking, // a pass happened, waiting for the "did it explode?" decryption
        Ended
    }

    struct Room {
        address host;
        Phase phase;
        uint8 lot; // current Sealed Snatch lot (0..2)
        uint8 holder; // Hot Potato holder (player index)
        uint8 thrower; // who passed the potato last
        uint8 passCount;
        uint64 deadline; // timeout for the current phase
        address[] players;
        int32[] scores;
        euint32[] chips; // secret remaining budget per player
        euint32[] bids; // secret bid for the current lot
        bool[] hasBid;
        uint8 bidCount;
        euint8 winnerHandle; // encrypted winner index of the current lot
        euint8 fuse; // hidden number of passes before the potato explodes
        ebool boomHandle; // encrypted "exploded on the last pass" flag
    }

    // ---------------------------------------------------------------- storage
    uint32 public immutable phaseSeconds;
    uint256 public roomCount;
    mapping(uint256 => Room) private _rooms;
    mapping(uint256 => mapping(address => uint8)) private _seat; // index + 1, 0 = not in room

    // ---------------------------------------------------------------- events
    event RoomCreated(uint256 indexed roomId, address indexed host);
    event PlayerJoined(uint256 indexed roomId, address indexed player, uint8 seat);
    event GameStarted(uint256 indexed roomId, uint8 players);
    event BidPlaced(uint256 indexed roomId, uint8 lot, uint8 seat);
    event LotClosed(uint256 indexed roomId, uint8 lot, bytes32 winnerHandle);
    event LotWon(uint256 indexed roomId, uint8 lot, uint8 winner, int32 points);
    event PotatoStarted(uint256 indexed roomId, uint8 holder);
    event PotatoPassed(uint256 indexed roomId, uint8 from, uint8 to, uint8 passCount, bytes32 boomHandle);
    event PotatoSafe(uint256 indexed roomId, uint8 holder);
    event PotatoExploded(uint256 indexed roomId, uint8 holder, uint8 thrower, bool timedOut);
    event GameEnded(uint256 indexed roomId);

    // ---------------------------------------------------------------- errors
    error NotInRoom();
    error WrongPhase();
    error RoomFull();
    error AlreadyJoined();
    error NotHost();
    error NotEnoughPlayers();
    error AlreadyBid();
    error TooEarly();
    error NotHolder();
    error BadTarget();

    /// @param _phaseSeconds seconds players get to bid or pass before anyone can force the game on
    constructor(uint32 _phaseSeconds) {
        phaseSeconds = _phaseSeconds;
    }

    // ================================================================ lobby

    function createRoom() external returns (uint256 roomId) {
        roomId = ++roomCount;
        _rooms[roomId].host = msg.sender;
        emit RoomCreated(roomId, msg.sender);
        _join(roomId);
    }

    function joinRoom(uint256 roomId) external {
        if (_rooms[roomId].host == address(0)) revert NotInRoom();
        _join(roomId);
    }

    function _join(uint256 roomId) private {
        Room storage r = _rooms[roomId];
        if (r.phase != Phase.Lobby) revert WrongPhase();
        if (r.players.length >= MAX_PLAYERS) revert RoomFull();
        if (_seat[roomId][msg.sender] != 0) revert AlreadyJoined();
        r.players.push(msg.sender);
        r.scores.push(0);
        r.hasBid.push(false);
        _seat[roomId][msg.sender] = uint8(r.players.length);
        emit PlayerJoined(roomId, msg.sender, uint8(r.players.length - 1));
    }

    /// @notice Host starts the game. Every player is dealt a secret budget of 100 chips.
    function startGame(uint256 roomId) external {
        Room storage r = _rooms[roomId];
        if (msg.sender != r.host) revert NotHost();
        if (r.phase != Phase.Lobby) revert WrongPhase();
        uint256 n = r.players.length;
        if (n < MIN_PLAYERS) revert NotEnoughPlayers();

        for (uint256 i = 0; i < n; i++) {
            euint32 c = FHE.asEuint32(STARTING_CHIPS);
            FHE.allowThis(c);
            FHE.allow(c, r.players[i]);
            r.chips.push(c);
            r.bids.push(c); // placeholder, overwritten every lot
        }
        emit GameStarted(roomId, uint8(n));
        _openLot(r, 0);
    }

    // ================================================================ round 1: Sealed Snatch

    /// @notice Points each lot is worth. Lots get more valuable, so saving chips is a real choice.
    function lotValue(uint8 lot) public pure returns (int32) {
        if (lot == 0) return 30;
        if (lot == 1) return 50;
        return 80;
    }

    function _openLot(Room storage r, uint8 lot) private {
        r.phase = Phase.SnatchBidding;
        r.lot = lot;
        r.bidCount = 0;
        for (uint256 i = 0; i < r.players.length; i++) r.hasBid[i] = false;
        r.deadline = uint64(block.timestamp + phaseSeconds);
    }

    /// @notice Submit a sealed bid. Bids above your remaining chips are silently capped at what you
    ///         have, so a bid never reveals your budget by failing.
    function placeBid(uint256 roomId, externalEuint32 encBid, bytes calldata inputProof) external {
        Room storage r = _rooms[roomId];
        if (r.phase != Phase.SnatchBidding) revert WrongPhase();
        uint8 s = _seatOf(roomId);
        if (r.hasBid[s]) revert AlreadyBid();

        euint32 bid = FHE.min(FHE.fromExternal(encBid, inputProof), r.chips[s]);
        FHE.allowThis(bid);
        FHE.allow(bid, msg.sender);
        r.bids[s] = bid;
        r.hasBid[s] = true;
        r.bidCount++;
        emit BidPlaced(roomId, r.lot, s);

        if (r.bidCount == r.players.length) _closeLot(roomId, r);
    }

    /// @notice Anyone can close a lot once the timer runs out. Missing bids count as zero.
    function closeLot(uint256 roomId) external {
        Room storage r = _rooms[roomId];
        if (r.phase != Phase.SnatchBidding) revert WrongPhase();
        if (block.timestamp < r.deadline) revert TooEarly();
        _closeLot(roomId, r);
    }

    /// @dev Finds the highest bid under FHE. Ties go to the lower seat. The winner pays their bid
    ///      from their secret budget; everybody else keeps theirs. Only the winner index is made
    ///      publicly decryptable.
    function _closeLot(uint256 roomId, Room storage r) private {
        uint256 n = r.players.length;
        euint32 zero = FHE.asEuint32(0);
        for (uint256 i = 0; i < n; i++) {
            if (!r.hasBid[i]) r.bids[i] = zero;
        }

        euint32 best = r.bids[0];
        euint8 idx = FHE.asEuint8(0);
        for (uint256 i = 1; i < n; i++) {
            ebool higher = FHE.gt(r.bids[i], best);
            best = FHE.select(higher, r.bids[i], best);
            idx = FHE.select(higher, FHE.asEuint8(uint8(i)), idx);
        }
        // nobody bid anything: no winner
        ebool anyBid = FHE.gt(best, uint32(0));
        idx = FHE.select(anyBid, idx, FHE.asEuint8(NO_WINNER));

        for (uint256 i = 0; i < n; i++) {
            ebool won = FHE.eq(idx, uint8(i));
            euint32 updated = FHE.select(won, FHE.sub(r.chips[i], r.bids[i]), r.chips[i]);
            FHE.allowThis(updated);
            FHE.allow(updated, r.players[i]);
            r.chips[i] = updated;
        }

        FHE.allowThis(idx);
        FHE.makePubliclyDecryptable(idx);
        r.winnerHandle = idx;
        r.phase = Phase.SnatchRevealing;
        emit LotClosed(roomId, r.lot, FHE.toBytes32(idx));
    }

    /// @notice Publish the decrypted winner with the KMS proof. Anyone can call it.
    function revealLot(uint256 roomId, uint8 winner, bytes calldata decryptionProof) external {
        Room storage r = _rooms[roomId];
        if (r.phase != Phase.SnatchRevealing) revert WrongPhase();

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(r.winnerHandle);
        FHE.checkSignatures(handles, abi.encode(winner), decryptionProof);

        int32 pts = 0;
        if (winner != NO_WINNER) {
            pts = lotValue(r.lot);
            r.scores[winner] += pts;
        }
        emit LotWon(roomId, r.lot, winner, pts);

        if (r.lot + 1 < LOT_COUNT) {
            _openLot(r, r.lot + 1);
        } else {
            _startPotato(roomId, r);
        }
    }

    // ================================================================ round 2: Hot Potato

    /// @dev The leader starts with the potato: a built-in catch-up mechanic.
    function _startPotato(uint256 roomId, Room storage r) private {
        uint8 leader = 0;
        for (uint256 i = 1; i < r.players.length; i++) {
            if (r.scores[i] > r.scores[leader]) leader = uint8(i);
        }
        // fuse in [1, 8] passes, generated onchain, visible to nobody
        euint8 f = FHE.add(FHE.randEuint8(8), uint8(1));
        FHE.allowThis(f);
        r.fuse = f;
        r.holder = leader;
        r.thrower = leader;
        r.passCount = 0;
        r.phase = Phase.PotatoPassing;
        r.deadline = uint64(block.timestamp + phaseSeconds);
        emit PotatoStarted(roomId, leader);
    }

    /// @notice The holder throws the potato to another player. The contract checks, under FHE,
    ///         whether this pass burns the fuse; only that yes/no is made decryptable.
    function passPotato(uint256 roomId, uint8 to) external {
        Room storage r = _rooms[roomId];
        if (r.phase != Phase.PotatoPassing) revert WrongPhase();
        uint8 s = _seatOf(roomId);
        if (s != r.holder) revert NotHolder();
        if (to == s || to >= r.players.length) revert BadTarget();

        r.passCount++;
        r.thrower = s;
        r.holder = to;
        ebool boom = FHE.eq(r.fuse, r.passCount);
        FHE.allowThis(boom);
        FHE.makePubliclyDecryptable(boom);
        r.boomHandle = boom;
        r.phase = Phase.PotatoChecking;
        emit PotatoPassed(roomId, s, to, r.passCount, FHE.toBytes32(boom));
    }

    /// @notice Publish whether the last pass exploded, with the KMS proof. Anyone can call it.
    function revealPass(uint256 roomId, bool exploded, bytes calldata decryptionProof) external {
        Room storage r = _rooms[roomId];
        if (r.phase != Phase.PotatoChecking) revert WrongPhase();

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(r.boomHandle);
        FHE.checkSignatures(handles, abi.encode(exploded), decryptionProof);

        if (exploded) {
            _explode(roomId, r, false);
        } else {
            r.phase = Phase.PotatoPassing;
            r.deadline = uint64(block.timestamp + phaseSeconds);
            emit PotatoSafe(roomId, r.holder);
        }
    }

    /// @notice Holding the potato too long is fatal: after the timer anyone can blow it up.
    function timeoutPotato(uint256 roomId) external {
        Room storage r = _rooms[roomId];
        if (r.phase != Phase.PotatoPassing) revert WrongPhase();
        if (block.timestamp < r.deadline) revert TooEarly();
        _explode(roomId, r, true);
    }

    function _explode(uint256 roomId, Room storage r, bool timedOut) private {
        r.scores[r.holder] += BOOM_PENALTY;
        if (!timedOut && r.thrower != r.holder) r.scores[r.thrower] += THROW_BONUS;
        // reveal the fuse afterwards so everyone can check it was fixed from the start
        FHE.makePubliclyDecryptable(r.fuse);
        r.phase = Phase.Ended;
        emit PotatoExploded(roomId, r.holder, r.thrower, timedOut);
        emit GameEnded(roomId);
    }

    // ================================================================ views

    function _seatOf(uint256 roomId) private view returns (uint8) {
        uint8 s = _seat[roomId][msg.sender];
        if (s == 0) revert NotInRoom();
        return s - 1;
    }

    function seatOf(uint256 roomId, address player) external view returns (bool seated, uint8 seat) {
        uint8 s = _seat[roomId][player];
        return (s != 0, s == 0 ? 0 : s - 1);
    }

    function getRoom(
        uint256 roomId
    )
        external
        view
        returns (
            address host,
            Phase phase,
            uint8 lot,
            uint8 holder,
            uint8 thrower,
            uint8 passCount,
            uint64 deadline,
            address[] memory players,
            int32[] memory scores,
            bool[] memory hasBid
        )
    {
        Room storage r = _rooms[roomId];
        return (r.host, r.phase, r.lot, r.holder, r.thrower, r.passCount, r.deadline, r.players, r.scores, r.hasBid);
    }

    /// @notice Encrypted handle of a player's remaining chips. Only that player can decrypt it.
    function chipsOf(uint256 roomId, uint8 seat) external view returns (euint32) {
        return _rooms[roomId].chips[seat];
    }

    /// @notice Encrypted handle of a player's bid on the current lot. Only that player can decrypt it.
    function bidOf(uint256 roomId, uint8 seat) external view returns (euint32) {
        return _rooms[roomId].bids[seat];
    }

    function winnerHandle(uint256 roomId) external view returns (euint8) {
        return _rooms[roomId].winnerHandle;
    }

    function boomHandle(uint256 roomId) external view returns (ebool) {
        return _rooms[roomId].boomHandle;
    }

    /// @notice Encrypted fuse. Only publicly decryptable after the potato explodes.
    function fuseHandle(uint256 roomId) external view returns (euint8) {
        return _rooms[roomId].fuse;
    }
}
