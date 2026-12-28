import { Platform, StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Text } from "./AppText";
import PhosphorIcon from "./PhosphorIcon";
import { ICONS } from "../../theme/icons";
import { fonts } from "../../theme/typography";
import { cardStripColors, cardStripSolidColor } from "../../theme/colors";

// Discover: a ribbon hanging from the card's top edge with the deck's place
// in the list (1-50). Gold / silver / bronze for the first three. Trend: the
// rest in the bottom strip's surface. Popular ('people') and liked ('likes'):
// the tab's icon above the number and the rest in the tab's colour; those
// lists skip decks at 0.
const RANK_MEDALS = {
  1: { body: ["#F5D16A", "#E2AE35"], text: "#4A3300" },
  2: { body: ["#E3E8EC", "#BFC7CF"], text: "#2E3640" },
  3: { body: ["#E8B07F", "#C98450"], text: "#3D1F08" },
};

const RANK_TABS = {
  people: { icon: ICONS.community, color: "#FF6B35" },
  likes: { icon: ICONS.favorite, color: "#F5576C" },
};

const RibbonTail = ({ color, style }) => (
  <View style={[styles.rankRibbonTail, style]}>
    <View style={[styles.rankTailLeft, { borderTopColor: color }]} />
    <View style={[styles.rankTailRight, { borderTopColor: color }]} />
  </View>
);

export default function RankRibbon({ rank, mode, gradientColors }) {
  const medal = RANK_MEDALS[rank];
  const tab = RANK_TABS[mode];
  // the card gradient under the ribbon (top-right) is about a third along;
  // opaque so iOS can draw the shadow from the bounds
  const plain = tab
    ? tab.color
    : cardStripSolidColor(gradientColors, 0.31) ??
      cardStripColors(gradientColors, 0.31)[0];
  const tail = medal ? medal.body[1] : plain;
  const textColor = medal ? medal.text : "#fff";
  return (
    <View style={styles.rankRibbon} pointerEvents="none">
      {/* solid base under the gradient: iOS draws the shadow from the bounds */}
      <View style={[styles.rankRibbonBodyBase, { backgroundColor: tail }]}>
        <LinearGradient
          colors={medal ? medal.body : [plain, plain]}
          style={[styles.rankRibbonBody, tab && styles.rankRibbonBodyWithIcon]}
        >
          {tab ? (
            <PhosphorIcon icon={tab.icon} size={11} color={textColor} />
          ) : null}
          <Text
            style={[
              styles.rankRibbonText,
              { color: textColor },
            ]}
          >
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
