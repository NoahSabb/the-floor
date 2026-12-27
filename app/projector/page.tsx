"use client";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { CategoryId, FloorData, GameDetails } from "../data";
import {
  challengeableCategories,
  columnsFor,
  isSamePiece,
  pieceOnFloor,
} from "../floor/floor";
import { categoryDisplayName } from "../categories/registry";
import { useCommunityCategories } from "../categories/useCommunityCategories";
import classNames from "classnames";
import { PROJECTOR_MESSAGE_TYPE } from "../presenter/page";
import Round from "./round";
import { useLocalStorage } from "usehooks-ts";
import confetti from "canvas-confetti";
import FloorPageLayout from "../components/FloorPageLayout";
import FloorButton from "../components/FloorButton";

interface Round {
  category: CategoryId;
  challenger: FloorData;
  defender: FloorData;
}

/** See the presenter: saved state is read after mount to keep hydration clean. */
const READ_AFTER_MOUNT = { initializeWithValue: false } as const;

export function Projector() {
  const [mounted, setMounted] = useState(false);

  const [gameDetails, setGameDetails, removeGameDetails] = useLocalStorage<
    GameDetails | undefined
  >("the-floor-data", undefined, READ_AFTER_MOUNT);

  const [savedSelectedFloorPiece, setSelectedFloorPiece] = useLocalStorage<
    FloorData | undefined
  >("the-floor-selected-floor-piece", undefined, READ_AFTER_MOUNT);

  const [savedRound, setRound] = useLocalStorage<Round | undefined>(
    "the-floor-round",
    undefined,
    READ_AFTER_MOUNT
  );

  // Saved state can outlive the game it belonged to (the projector was closed
  // when the game ended, say). A selection or round naming a tile that is not
  // on this floor is ignored: a stale selection made every tile unclickable,
  // and a stale round opened the new game on the old game's duel.
  const selectedFloorPiece = useMemo(
    () => pieceOnFloor(gameDetails?.data ?? [], savedSelectedFloorPiece),
    [gameDetails, savedSelectedFloorPiece]
  );

  const round = useMemo(() => {
    if (!savedRound) return undefined;
    const pieces = gameDetails?.data ?? [];
    const onFloor = (who: FloorData) =>
      pieces.some((piece) => isSamePiece(piece, who));
    return onFloor(savedRound.challenger) && onFloor(savedRound.defender)
      ? savedRound
      : undefined;
  }, [gameDetails, savedRound]);

  const cols = columnsFor(gameDetails?.data?.length ?? 0);

  const inPlay = useMemo(
    () => [
      ...(gameDetails?.data?.map((piece: FloorData) => piece.category) ?? []),
      round?.category,
    ],
    [gameDetails, round?.category]
  );
  const { categories: communityCategories } = useCommunityCategories(inPlay);

  const [isRandomizing, setIsRandomizing] = useState(false);

  // Ensure we only render after hydration to avoid mismatch
  useEffect(() => {
    setMounted(true);
  }, []);

  const onRestart = useCallback(() => {
    removeGameDetails();
    setSelectedFloorPiece(undefined);
    setRound(undefined);
  }, [removeGameDetails, setSelectedFloorPiece, setRound]);

  const randomizeIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const randomizeTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const finalSelectedPieceRef = useRef<FloorData | null>(null);

  const onRandomize = useCallback(() => {
    setIsRandomizing(true);

    // Clear any existing randomize timers
    if (randomizeIntervalRef.current) {
      clearInterval(randomizeIntervalRef.current);
    }
    if (randomizeTimeoutRef.current) {
      clearTimeout(randomizeTimeoutRef.current);
    }

    const allPieces = gameDetails?.data ?? [];
    const notYetPlayed = allPieces.filter((piece) => !piece.hasPlayed);
    // Players who haven't had a duel go first; once everyone has, the
    // randomizer picks from the whole floor, as on the show.
    const unrandomizedPieces =
      notYetPlayed.length > 0 ? notYetPlayed : allPieces;

    if (unrandomizedPieces.length === 0) {
      setIsRandomizing(false);
      return;
    }

    // Start interval that picks a random piece four times a second
    randomizeIntervalRef.current = setInterval(() => {
      const randomFloorPiece =
        unrandomizedPieces[
          Math.floor(Math.random() * unrandomizedPieces.length)
        ];
      if (randomFloorPiece) {
        finalSelectedPieceRef.current = randomFloorPiece;
        setSelectedFloorPiece(randomFloorPiece);
      }
    }, 250);

    // Random duration between 2 and 4 seconds
    const randomDuration = 2000 + Math.random() * 2000;

    // After random duration, stop the interval and mark the final piece as randomized
    randomizeTimeoutRef.current = setTimeout(() => {
      if (randomizeIntervalRef.current) {
        clearInterval(randomizeIntervalRef.current);
        randomizeIntervalRef.current = null;
      }

      const finalPiece = finalSelectedPieceRef.current;
      if (finalPiece) {
        setIsRandomizing(false);
        setGameDetails((prev) => {
          return {
            ...prev,
            data:
              prev?.data?.map((piece) => ({
                ...piece,
                hasPlayed:
                  piece.person === finalPiece.person ? true : piece.hasPlayed,
              })) ?? [],
          };
        });
      }
    }, randomDuration);
  }, [gameDetails, setSelectedFloorPiece, setGameDetails]);

  useEffect(() => {
    const channel = new BroadcastChannel("the-floor-projector");
    channel.addEventListener("message", (event) => {
      switch (event.data.type) {
        case PROJECTOR_MESSAGE_TYPE.RANDOMIZER:
          onRandomize();
          break;
        case PROJECTOR_MESSAGE_TYPE.GO_BACK_TO_FLOOR:
          setSelectedFloorPiece(undefined);
          break;
        case PROJECTOR_MESSAGE_TYPE.RESTART:
          onRestart();
          break;
        default:
          // Round-level messages are handled by the round itself.
          break;
      }
    });

    // Cleanup on unmount
    return () => {
      if (randomizeIntervalRef.current) {
        clearInterval(randomizeIntervalRef.current);
      }
      if (randomizeTimeoutRef.current) {
        clearTimeout(randomizeTimeoutRef.current);
      }

      channel.close();
    };
  }, [onRestart, onRandomize, setSelectedFloorPiece]);

  const highlightedFloorPieceCategories = useMemo(
    () =>
      challengeableCategories(gameDetails?.data ?? [], selectedFloorPiece, cols),
    [selectedFloorPiece, gameDetails, cols]
  );

  const onSelectOrMerge = (
    winner: FloorData,
    loser: FloorData,
    newCategory: CategoryId
  ) => {
    const newWinnerPiece = {
      ...winner,
      hasPlayed: true,
      category: newCategory,
    };

    const newFloorPieces =
      gameDetails?.data?.map((piece: FloorData) => {
        // Overwrite the newly selected floor piece with the winning one (existing piece for now)
        if (
          piece.category === loser.category &&
          piece.person === loser.person
        ) {
          return newWinnerPiece;
        }

        if (
          piece.category === winner.category &&
          piece.person === winner.person
        ) {
          return newWinnerPiece;
        }

        return piece;
      }) ?? [];

    setGameDetails((prev) => {
      return {
        ...prev,
        data: newFloorPieces,
      };
    });
    setSelectedFloorPiece(newWinnerPiece);
    setRound(undefined);
  };

  const onStartRound = useCallback(
    (floorPiece: FloorData) => {
      if (selectedFloorPiece == null) {
        setSelectedFloorPiece(floorPiece);
        return;
      }

      setRound({
        category: floorPiece.category,
        challenger: selectedFloorPiece,
        defender: floorPiece,
      });
    },
    [selectedFloorPiece, setSelectedFloorPiece, setRound]
  );

  const whoIsRemaining = useMemo(
    () =>
      new Set(gameDetails?.data?.map((piece: FloorData) => piece.person) ?? []),
    [gameDetails]
  );

  useEffect(() => {
    if (whoIsRemaining.size === 1) {
      const timeout = setInterval(() => {
        // Confetti
        confetti({
          particleCount: 100,
          spread: 300,
          origin: { y: 0.5 },
        });
      }, 2000);

      return () => clearInterval(timeout);
    }
  }, [whoIsRemaining]);

  // Saved state is only known after mount; until then render the same empty
  // floor the server did, rather than "Game not found".
  if (!mounted) {
    return (
      <FloorPageLayout>
        <div className="grid grid-cols-4 grid-rows-10 h-full p-20 w-full" />
      </FloorPageLayout>
    );
  }

  if (!gameDetails) {
    return (
      <FloorPageLayout>
        <div className="flex flex-col items-center justify-center h-full text-white text-xl gap-4 font-bold w-full">
          <p className="text-center">Game not found</p>
          <p className="text-center">Go back to start a new game</p>
          <FloorButton
            variant="rectangular"
            className="font-semibold"
            onClick={() => (window.location.href = "/presenter")}
          >
            Go Back
          </FloorButton>
        </div>
      </FloorPageLayout>
    );
  }

  if (whoIsRemaining.size === 1) {
    return (
      <FloorPageLayout>
        <div className="flex flex-col items-center justify-center h-full text-white text-9xl font-bold w-full">
          <p className="text-center">{Array.from(whoIsRemaining)[0]} wins!</p>
        </div>
      </FloorPageLayout>
    );
  }

  if (round) {
    return (
      <Round
        category={round.category}
        challenger={round.challenger}
        defender={round.defender}
        onFinish={onSelectOrMerge}
      />
    );
  }

  return (
    <FloorPageLayout>
      <div
        className="grid h-full p-20 w-full"
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      >
        {gameDetails?.data?.map((floorPiece: FloorData, index: number) => {
          const isSameCategoryAndPerson =
            selectedFloorPiece?.category === floorPiece.category &&
            selectedFloorPiece?.person === floorPiece.person;

          const isHighlighted = highlightedFloorPieceCategories.includes(
            floorPiece.category
          );

          return (
            <FloorPiece
              key={floorPiece.category + "-" + index}
              floorPiece={floorPiece}
              categoryName={categoryDisplayName(
                floorPiece.category,
                communityCategories
              )}
              isSelected={isSameCategoryAndPerson}
              isHighlighted={!isRandomizing && isHighlighted}
              isRandomizing={isRandomizing}
              onSelect={onStartRound}
              selectedFloorPiece={selectedFloorPiece}
            />
          );
        })}
      </div>
    </FloorPageLayout>
  );
}

function FloorPiece({
  floorPiece,
  categoryName,
  isSelected,
  isRandomizing = false,
  isHighlighted = isRandomizing,
  onSelect,
  selectedFloorPiece,
}: {
  floorPiece: FloorData;
  /** Display name for the tile's category -- ids are opaque for community ones. */
  categoryName: string;
  /** Selected floor piece */
  isSelected: boolean;
  /** Highlighted floor piece surrounding the selected floor piece */
  isHighlighted: boolean;

  isRandomizing: boolean;
  onSelect: (floorPiece: FloorData) => void;
  selectedFloorPiece?: FloorData;
}) {
  const onClick = () => {
    if (!isHighlighted && selectedFloorPiece) return;

    onSelect(floorPiece);
  };

  return (
    <button
      className={classNames(
        "flex flex-col items-center justify-center border border-white font-bold h-20 min-h-20",
        {
          "bg-blue-100 text-black": isSelected,
          "bg-blue-400": isHighlighted,
          "text-white": !isSelected && !isHighlighted,
          "border-yellow-500 border-2": isHighlighted,
        }
      )}
      onClick={onClick}
    >
      <p>{floorPiece.person}</p>
      {(isSelected || isHighlighted) && !isRandomizing && <p>{categoryName}</p>}
    </button>
  );
}

export default function ProjectorPage({ params }: { params: Promise<any> }) {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <Projector />
    </Suspense>
  );
}
