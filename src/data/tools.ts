import {VERSION as LT50_VERSION} from '../lib/lt50.js';
import {VERSION as CELLSHAPE_VERSION} from '../lib/cellshape.js';
import {VERSION as LEAFAREA_VERSION} from '../lib/leafarea.js';
import {VERSION as TDNA_VERSION} from '../lib/tdna.js';
import {VERSION as QPCR_VERSION} from '../lib/qpcr.js';
import {VERSION as CELLFREE_VERSION} from '../lib/cellfree.js';
// Research tools published on the site. Each tool has its own page at tools/<slug>/ in both languages.
// Tool names are in English on both the Japanese and English pages, and used as they are for titles.
// version and updated also appear in the tool's citation, so change them together with the tool.
export interface Tool {
 slug:string; name:string; version:string; updated:string;
 // Tools of the same kind are listed together under a folding heading on /tools/.
 group?:string;
 summary:{ja:string;en:string};
 history:{version:string;date:string;ja:string;en:string}[];
}

// Group names, like the tool names, are in English on both language versions.
export interface ToolGroup { key:string; name:string; summary:{ja:string;en:string}; }

export const toolGroups:ToolGroup[] = [
 {
  key:'primer',
  name:'Primer Designers',
  summary:{
   ja:'PCRのプライマーを設計するツール。',
   en:'Tools that design primers for PCR.',
  },
 },
];
export const tools:Tool[] = [
 {
  slug:'lt50', name:'LT50 Calculator', version:LT50_VERSION, updated:'2026-11-21',
  summary:{
   ja:'Excelから温度と生存率（または電解質漏出率）を貼り付けるだけで、シグモイド曲線を当てはめてLT50と95%信頼区間を求め、グラフを描きます。',
   en:'Paste temperatures and survival (or electrolyte leakage) from a spreadsheet to fit a sigmoid curve, estimate LT50 with a 95% confidence interval and draw the graph.',
  },
  history:[
   {version:'1.2',date:'2026-11-21',ja:'「結果をコピー」の列名を画面の表と同じにし、ボタンの並びと名前を他のツールとそろえた。計算方法は変更なし',en:'Column names of “Copy results” now match the table on screen; buttons ordered and named as in the other tools. Calculations unchanged'},
   {version:'1.1',date:'2026-11-10',ja:'グラフの表示を改善（系列ごとの色の選択、LT50の値の表示切り替え、黒枠と目盛り、温度軸の向きの選択）。計算方法は変更なし',en:'Improved graph display (per-series colours, toggle for LT50 values, framed axes with ticks, choice of temperature direction). Calculations unchanged'},
   {version:'1.0',date:'2026-11-10',ja:'公開',en:'First release'},
  ],
 },
 {
  slug:'cellshape', name:'Cell Shape Analyzer', version:CELLSHAPE_VERSION, updated:'2026-12-18',
  summary:{
   ja:'葉・茎・根の切片などの顕微鏡画像から、細胞を深層学習（Cellpose）で検出して数え、表皮・柵状組織・皮層などの領域ごとに面積・縦横比・円形度・充実度などを計算します。',
   en:'Detects and counts cells in microscope images of sections of leaves, stems and roots with deep learning (Cellpose), and calculates area, aspect ratio, circularity, solidity and other measures for each region, such as the epidermis, palisade mesophyll or cortex.',
  },
  history:[
   {version:'2.5',date:'2026-12-18',ja:'不具合の修正。従来の方法で、壁のコントラストが低い画像や「細かく分ける」側で細胞の種が丸め誤差で消え、細胞が検出されないことがあったのを直した（検出結果が少し変わる）。スケールより先に囲んだ領域が検出されないままになる、後から描いた領域や検出方法の切り替えで他の領域の描き方が変わってしまう、描いた細胞が離れた断片に分かれる、縁にかかる細胞のうち領域内の部分が小さいものが「組織の一部」の細胞数から漏れる、スケールバーの下の箱をバーと取り違える、を直した。領域の描き方は領域の一覧で変えられるようにした。細胞間隙は色を付けず、輪郭だけで表示するようにした（隣り合う細胞間隙の境目の線は描かない）。ウィンドウの高さによって、色分けしたときに画像が細かく震え続けることがあったのを直した',en:'Bug fixes. With the classic method, cell seeds could be lost to rounding on images with faint walls or towards “More cells”, so that no cells were found (results change slightly). Also fixed: regions outlined before the scale was set were never detected; drawing another region or switching the method changed how other regions were drawn; a drawn cell could fall into separate pieces; cut cells with only a small part inside the region were left out of the count for parts of a tissue; a box behind the scale bar was taken for the bar. How each region is drawn can now be changed in the list of regions. Intercellular spaces are now shown as outlines only, without colour (with no line between neighbouring spaces). Fixed the image shaking continuously at some window heights when cells were coloured by a measurement'},
   {version:'2.4',date:'2026-12-11',ja:'Cellpose の輪郭をさらになめらかにした（元の大きさに戻すとき、近くの4 × 4画素をガウス関数で重み付け）。残っていた階段状の段差がなくなり、Python 版 Cellpose を元の解像度で実行した結果との一致度も上がる',en:'Cellpose outlines are smoother still (scaling back weights the 4 × 4 nearest pixels with a Gaussian): the remaining steps are gone, and the results are closer to Python Cellpose run at full resolution'},
   {version:'2.3',date:'2026-12-11',ja:'Cellpose の細胞の輪郭がギザギザ（階段状）にならないようにした（縮小して求めた形を元の大きさに戻すとき、なめらかに補間する）。Python 版 Cellpose を元の解像度で実行した結果（resample=True）との一致度が上がる',en:'Cellpose outlines are no longer jagged (the shapes found on the reduced image are scaled back with smooth interpolation), bringing them closer to Python Cellpose run at full resolution (resample = True)'},
   {version:'2.2',date:'2026-12-11',ja:'Cellpose では画像全体の細胞を先に検出し、重心が領域内にある細胞をその領域の細胞にするよう変更（細胞が領域の縁で切れなくなり、手直しも画像全体で1回で済む）。手順を「検出 → 領域」の順にした。トルイジンブルー染色の明視野像の例を追加',en:'With Cellpose, the cells of the whole image are detected first and each region takes the cells whose centroid lies inside it (cells are no longer cut by the region edge, and corrections are made once for the whole image). Detection now comes before regions in the steps. Added an example of a bright-field section stained with toluidine blue'},
   {version:'2.1',date:'2026-12-11',ja:'画像を読み込むとスケールバーを自動で探し、バーの長さ（µm）を入力するだけでスケールが決まるようにした。前回と同じ長さのバーは前回の値を使う。計算方法は変更なし',en:'The scale bar is found automatically when an image is loaded; typing its length (µm) sets the scale. A bar of the same length as last time takes the previous value. Calculations unchanged'},
   {version:'2.0',date:'2026-12-11',ja:'細胞の検出の初期設定を、深層学習の Cellpose（cyto3 モデル、ブラウザ上で実行）に変更。これまでの方法も「従来の方法」として選べる（結果は1.1と同じ）。保存する設定に検出方法を追加。明視野で細胞壁に沿って染まった葉緑体や細胞質を無視する「細い線だけを細胞壁として使う」を追加',en:'Cells are now detected by default with the deep-learning method Cellpose (cyto3 model, run in the browser). The previous method remains available as “Classic” (same results as 1.1). The detection method is recorded with the settings. Added “Use only thin lines as cell walls” to ignore chloroplasts and cytoplasm stained along the walls in bright-field images'},
   {version:'1.1',date:'2026-11-21',ja:'「領域ごとの値を保存（CSV）」をなくし（中身は「結果をコピー」と同じ）、「細胞ごとの値」のCSVの各行に検出の設定を付けた。領域を続けて囲めるようにした。計算方法は変更なし',en:'Removed “Save values per region (CSV)” (the same as “Copy results”); each row of the per-cell CSV now records the detection settings. Regions can be outlined one after another. Calculations unchanged'},
   {version:'1.0',date:'2026-11-20',ja:'公開',en:'First release'},
  ],
 },
 {
  slug:'leafarea', name:'Leaf Area Analyzer', version:LEAFAREA_VERSION, updated:'2026-11-21',
  summary:{
   ja:'植物を上から撮影した写真で、シャーレやポットなどの領域を囲むと、その中の緑色の部分を株ごとに分けて数え、葉の面積（投影面積）・凸包の面積・直径などを計算します。タイムラプスなど同じ位置で撮った写真は、フォルダごとまとめて解析し、株ごとの成長を表とグラフにできます。',
   en:'Outline a region such as a plate or a pot in a photograph of plants taken from above: the green parts inside are separated into plants and counted, and their leaf area (projected area), convex hull area, diameter and other measures are calculated. A series taken from the same position, such as a time-lapse, can be analysed as a whole folder, giving the growth of each plant as a table and a graph.',
  },
  history:[
   {version:'1.2',date:'2026-11-21',ja:'緑の薄い暗い部分（葉柄や葉の縁）も、株につながっていれば含めるようにした（初期設定。背景の明るさの70%より暗い部分）。面積は以前の版より大きくなる',en:'Darker parts that are hardly green (petioles, leaf margins) are now included when connected to a plant (on by default: darker than 70% of the background brightness). Areas are larger than with earlier versions'},
   {version:'1.1',date:'2026-11-21',ja:'まとめて解析した結果に、撮影日時を横軸にした変化のグラフ（領域ごとの平均・株ごと）を追加。計算方法は変更なし',en:'Added a graph of the batch results against the date taken (mean per region or each plant). Calculations unchanged'},
   {version:'1.0',date:'2026-11-20',ja:'公開',en:'First release'},
  ],
 },
 {
  slug:'tdna', name:'T-DNA Primer Designer', group:'primer', version:TDNA_VERSION, updated:'2026-12-06',
  summary:{
   ja:'T-DNA挿入変異体（SALK・SAIL・GABI-Katなど）のジェノタイピング用プライマー（LP・RP）を、Primer3で設計します。シロイヌナズナはAGIコードや染色体上の位置から、ほかの生物はFASTAの配列から設計でき、フランキング配列を貼り付けると挿入位置と向きを自動で求めます。野生型とT-DNAのバンドの大きさも示します。',
   en:'Design primers (LP and RP) with Primer3 for genotyping T-DNA insertion lines such as SALK, SAIL and GABI-Kat. Start from an AGI code or a chromosome position for Arabidopsis, or from a FASTA sequence for any species; paste the flanking sequence to find the insertion site and its direction automatically. The sizes of the wild-type and T-DNA bands are shown.',
  },
  history:[
   {version:'1.0',date:'2026-12-06',ja:'公開',en:'First release'},
  ],
 },
 {
  slug:'qpcr', name:'qPCR Primer Designer', group:'primer', version:QPCR_VERSION, updated:'2026-12-06',
  summary:{
   ja:'定量PCR（qPCR）用のプライマーをPrimer3で設計します。シロイヌナズナは遺伝子のIDか名前だけで、Ensemblから転写産物の配列とエキソンの構造を取り寄せ、イントロンをはさむ位置に設計できます。設計したプライマーがほかの遺伝子も増やさないかを、ブラウザの中でPCRを模擬して調べます。',
   en:'Design primers for quantitative PCR with Primer3. For Arabidopsis, a gene ID or name is enough: the transcript sequence and its exon structure come from Ensembl, so the product can be made to span an intron. What else the primers would amplify is checked by simulating the PCR in your browser.',
  },
  history:[
   {version:'1.0',date:'2026-12-06',ja:'公開',en:'First release'},
  ],
 },
 {
  slug:'cellfree', name:'Cell-Free Primer Designer', group:'primer', version:CELLFREE_VERSION, updated:'2026-12-06',
  summary:{
   ja:'コムギ胚芽無細胞タンパク質合成系の発現鋳型を、クローニングを介さず2段階のPCR（split PCR法）で作るためのプライマーを設計します。コード配列を入れると、1st PCRの遺伝子特異的プライマー、2nd PCRの共通プライマー、でき上がる鋳型とタンパク質の配列を示し、参照配列に対してほかの配列も増やさないかを調べます。ベータ版です。',
   en:'Design the primers that make an expression template for wheat germ cell-free protein synthesis by two rounds of PCR (the split PCR method), without cloning. From a coding sequence it gives the gene-specific primers of the 1st PCR, the common primers of the 2nd PCR, the template and the protein it encodes, and checks what else the primers would amplify in a reference. Beta version.',
  },
  history:[
   {version:'0.9',date:'2026-12-06',ja:'公開（ベータ版）',en:'First release (beta)'},
  ],
 },
];
export const toolUrlBase = 'https://www.adaptationbiology.com';
