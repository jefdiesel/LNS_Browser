// The shared look: palette and type tokens, the same names in every app (Names Wallet is the
// reference). Every kit part holds one (`property Look look: Look {}`); an app may pass its own.
import QtQuick
import Logos.Theme

QtObject {
    readonly property color slate: Theme.palette.background
    readonly property color card: Theme.isDark ? Theme.palette.backgroundSecondary : Theme.palette.surfaceRaised
    readonly property color raised: Theme.isDark ? Theme.palette.surface : Theme.palette.backgroundButton
    readonly property color hover: Theme.palette.surfaceInteractiveHover
    readonly property color line: Theme.palette.border
    readonly property color ink: Theme.palette.text
    readonly property color dim: Theme.palette.textSecondary
    readonly property color faint: Theme.palette.textPlaceholder   // placeholders only
    // The accent: the primary button's fill, focus rings, a chosen row. Nothing else.
    readonly property color brass: Theme.isDark ? Theme.palette.warning : Theme.palette.primary
    readonly property color alarm: Theme.palette.error             // problem status lines only
    readonly property color good: Theme.palette.success            // done status lines only
    // Waiting (amber): a one-way link, a level not reached, "Changes not saved". Never a problem.
    readonly property color waitTone: Theme.isDark ? "#F5A524" : "#A15C00"
    readonly property string sans: "Avenir Next"
    readonly property string mono: "Menlo"
    readonly property int pageWidth: 680       // a page column, at most
    readonly property int indexWidth: 300      // an index beside a page
    readonly property int edge: 56             // from the window's edge to everything
    function px(size) { return Math.round(size * (Theme.typography.scale || 1)) }
    // the type tokens (plan D): the size at scale 1; the weight goes with it where the part draws it
    readonly property int appNameSize: 20      // Bold, "Level Builder"
    readonly property int tabSize: 17          // app bar tabs: DemiBold current, Normal others
    readonly property int levelNameSize: 17    // DemiBold, the level name in the app bar
    readonly property int panelTabSize: 15     // side tabs
    readonly property int pageTitleSize: 28    // DemiBold
    readonly property int leadSize: 17         // Medium, dim: the sentence under a page title
    readonly property int sectionSize: 19      // DemiBold: page sections, Card headings, Sheet titles
    readonly property int listHeadSize: 18     // Bold + a 17 dim count: "Your levels · 7"
    readonly property int panelTitleSize: 17   // DemiBold: editor and world pane sections
    readonly property int captionSize: 14      // Medium, dim: field labels, chip group captions
    readonly property int bodySize: 15         // Normal, dim: help lines, notes
    readonly property int factsSize: 14        // Normal, dim: status bar facts
    readonly property int idSize: 13           // Menlo, dim: keys, folders, paths
    readonly property int keycapSize: 13       // DemiBold in a 1 px line box
    readonly property int canvasSize: 12       // text drawn on the level and the strip
    /** A StatusLine's text size (16; the mark is as big). */
    function statusPx() { return px(16) }
    /** A StatusLine kind's colour: "working" dim, "waiting" amber, "problem" alarm, "done" good. */
    function kindColor(kind) {
        return kind === "problem" || kind === "alarm" ? alarm : kind === "done" || kind === "good" ? good : kind === "waiting" ? waitTone : dim
    }
    // The tip layer (kit/Tip.qml) the app puts above everything; null in a part's own default Look,
    // which then draws no tips.
    property Item tips: null
    // The layer Select lists and Callouts open in (over everything but the tip). Without one they open
    // in the window's content item.
    property Item overlay: null
    // How many Select lists, Callouts and Sheets are open: the app runs no shortcut while one is (plan A4).
    property int popups: 0
}
