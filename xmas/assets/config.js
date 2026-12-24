/* ============================================================
   CONFIG ＝ 映像を差し替える時に直すのはここだけ
   film / poster   : 映像と最初のコマ（assets/ 以下）
   pauseStar       : 映像を止める1回目の秒（星をタップ待ち。5.5＝電飾の直前）
   pauseGift       : 映像を止める2回目の秒（プレゼントをタップ待ち。16.5＝箱が閉じたまま中央）
   starPos/giftPos : タップ待ちの札の位置。「映像の中の％」（左上が 0,0）。
                     画面の cover の切り抜きを計算して置き直す
   filmAspect      : 映像の縦横比（読み込めたら映像の実寸を優先）
   focusY          : 横長の画面で上下が切れる時、映像のどの高さを残すか（%・小さいほど上を残す）
   flashLead       : 映像の終わりの何秒前から画面を金白に満たすか
   waitFilmMs      : 映像の読み込みが「進まないまま」待つ最長ms（進みが出ている間は打ち切らない。
                     超えたら映像の段を飛ばして手紙へ。あとで届けば次回から映像つきになる）
   stallMs         : 再生が止まったまま動かない時、映像を諦めて手紙へ進むまでのms
   pausedMs        : OSなどに止められたまま戻らない時、映像を諦めて手紙へ進むまでのms
   slowLead/slowRate: 止める手前 slowLead 秒から再生速度を 1→slowRate に落としてから止める
   ============================================================ */
const CONFIG = {
  film: 'assets/film.mp4', poster: 'assets/poster.jpg',
  pauseStar: 5.5, pauseGift: 16.5,
  starPos: { x: 50, y: 12 }, giftPos: { x: 50, y: 60 },
  filmAspect: 16 / 9, focusY: 28,
  flashLead: 0.6, waitFilmMs: 20000, stallMs: 9000, pausedMs: 8000,
  slowLead: 0.5, slowRate: 0.3
};
