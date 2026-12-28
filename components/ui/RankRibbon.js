import { Platform, StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Text } from "./AppText";
import PhosphorIcon from "./PhosphorIcon";
import { ICONS } from "../../theme/icons";
import { fonts } from "../../theme/typography";

// Discover: a ribbon hanging from the card's top edge with the deck's place
// in the list, for the first three only: gold / silver / bronze. Popular
// ('people') and liked ('likes') have the tab's icon above the number.
export const RANK_LIMIT = 3;
const RANK_MEDALS = {
  1: { body: ["#F5D16A", "#E2AE35"], text: "#4A3300" },
  2: { body: ["#E3E8EC", "#BFC7CF"], text: "#2E3640" },
  3: { body: ["#E8B07F", "#C98450"], text: "#3D1F08" },
};

const RANK_ICONS = {
  people: ICONS.community,
  likes: ICONS.favorite,
};

const RibbonTail = ({ color, style }) => (
  <View style={[styles.rankRibbonTail, style]}>
    <View style={[styles.rankTailLeft, { borderTopColor: color }]} />
    <View style={[styles.rankTailRight, { borderTopColor: color }]} />
  </View>
);

export default function RankRibbon({ rank, mode }) {
  const medal = RANK_MEDALS[rank];
  const icon = RANK_ICONS[mode];
  if (!medal) return null;
  const tail = medal.body[1];
  return (
    <View style={styles.rankRibbon} pointerEvents="none">
      {/* solid base under the gradient: iOS draws the shadow from the bounds */}
      <View style={[styles.rankRibbonBodyBase, { backgroundColor: tail }]}>
        <LinearGradient
          colors={medal.body}
          style={[styles.rankRibbonBody, icon && styles.rankRibbonBodyWithIcon]}
        >
          {icon ? (
            <PhosphorIcon icon={icon} size={11} color={medal.text} />
          ) : null}
          <Text style={[styles.rankRibbonText, { color: medal.text }]}>
            {rank}
          </Text>
        </LinearGradient>
      </View>
      {/* forked end: two triangles. A shadow can't follow their shape
          cheaply, so on iOS two faint copies below stand in for it. */}
      <View>
        {Platform.OS === "ios" ? (
          <>
            <RibbonTail color="rgba(0, 0, 0, 0.06)" style={styles.rankTailShadowNear} />
            <RibbonTail color="rgba(0, 0, 0, 0.09)" style={styles.rankTailShadowFar} />
          </>
        ) : null}
        <RibbonTail color={tail} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  rankRibbon: {
    position: "absolute",
    top: 0,
    right: 12,
    width: 32,
    zIndex: 20,
  },
  rankRibbonBodyBase: {
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 2,
  },
  rankRibbonBody: {
    height: 38,
    alignItems: "center",
    paddingTop: 6,
  },
  // popular / liked: the tab's icon above the number
  rankRibbonBodyWithIcon: {
    height: 44,
    paddingTop: 5,
  },
  rankRibbonText: {
    fontFamily: fonts.bold,
    fontSize: 16,
    lineHeight: 19,
    letterSpacing: -0.3,
  },
  rankRibbonTail: {
    flexDirection: "row",
  },
  rankTailShadowNear: {
    position: "absolute",
    top: 1,
    left: 0,
  },
  rankTailShadowFar: {
    position: "absolute",
    top: 2,
    left: 0,
  },
  rankTailLeft: {
    width: 0,
    height: 0,
    borderTopWidth: 8,
    borderRightWidth: 16,
    borderRightColor: "transparent",
  },
  rankTailRight: {
    width: 0,
    height: 0,
    borderTopWidth: 8,
    borderLeftWidth: 16,
    borderLeftColor: "transparent",
  },
});
