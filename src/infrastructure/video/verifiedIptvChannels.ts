// Tracks sampled anonymously from public HLS streams.
// Match the upstream channel id and exact HTTPS stream URL so a replacement is never assumed to be HD.
type VerifiedIptvChannel = readonly [
  tvgId: string,
  streamUrl: string,
  width: number,
  height: number,
  codec: 'h264' | 'hevc',
  displayName?: string,
];

const VERIFIED_IPTV_CHANNELS: Readonly<Partial<Record<string, readonly VerifiedIptvChannel[]>>> = {
  "https://iptv-org.github.io/iptv/languages/zho.m3u": [
    ["CGNTVChinese.tw@SD", "https://d3e05csss9c272.cloudfront.net/out/v1/f0bf71c57581470fb9379f603e8f5d83/CGNWebLiveCN.m3u8", 1920, 1080, "h264"],
    ["CGTNGlobalBiz.cn@SD", "https://fastlive.cctvplus.com/out/v1/2b3d8a0c805d437f9dc85b764c2ac599/index.m3u8", 1920, 1080, "h264", "CGTN 环球财经"],
    ["DiscoveringChina.cn@SD", "https://fastlive.cctvplus.com/out/v1/8442c3bfd4c64a3984389328f6087879/index.m3u8", 1920, 1080, "h264", "发现中国"],
    ["CloseUpChina.cn@SD", "https://fastlive.cctvplus.com/out/v1/8b4721e0e55f41c0b6dc1f62a79f4a2d/index.m3u8", 1920, 1080, "h264", "近观中国"],
    ["ChinaTravel.cn@SD", "https://fastlive.cctvplus.com/out/v1/ca6f9297b7314a63959435028af287fc/index.m3u8", 1920, 1080, "h264", "中国文旅"],
  ],
  "https://iptv-org.github.io/iptv/countries/cn.m3u": [
    ["GuizhouTV.cn@SD", "https://gc6b9g2jvpee.gzstv.com/live/20261203zbtest_4K.m3u8", 3840, 2160, "hevc", "贵州卫视"],
    ["AnhuiTV.cn@SD", "https://restream.pdtvhd.com/memfs/c1cd2ed0-3b2b-4c25-af98-a7fb0b1eb130.m3u8", 1920, 1080, "h264", "安徽卫视"],
    ["LanzhouComprehensiveNewsChannel.cn@SD", "https://liveplus.lzr.com.cn/xwzh/HD/live.m3u8", 1920, 1080, "h264", "兰州新闻综合"],
    ["VoATVChina.cn@SD", "https://voa-ingest.akamaized.net/hls/live/2033878/tvmc08/playlist.m3u8", 1920, 1080, "h264"],
    ["ZhejiangInternationalChannel.cn@SD", "https://ali-m-l.cztv.com/channels/lantian/channel10/1080p.m3u8", 1920, 1080, "h264", "浙江国际"],
    ["HunanEconomyChannel.cn@SD", "https://p8.vzan.com/slowlive/415983998730568937/live.m3u8", 1920, 1080, "h264", "湖南经视"],
    ["YichangSanxiaGeneralChannel.cn@SD", "https://liveplay.ycrmt.cn/sxgd/zhpd.m3u8", 1920, 1080, "h264", "宜昌三峡综合"],
    ["LanzhouCultureTourismChannel.cn@SD", "https://liveplus.lzr.com.cn/wlpd/HD/live.m3u8", 1920, 1080, "h264", "兰州文化旅游"],
    ["YichangSanxiaTravelLifeChannel.cn@SD", "https://liveplay.ycrmt.cn/sxgd/lysh.m3u8", 1920, 1080, "h264", "宜昌三峡旅游生活"],
    ["XizangTVChinese.cn@SD", "https://pili-live-hls-zdzz-tv.zzxwcm.cn/zdzz-tv/nqzh.m3u8", 1920, 1080, "h264", "西藏卫视汉语频道"],
    ["XizangTVTibetan.cn@SD", "https://live.vtibet.cn/live/ZYWS20261016.stream.m3u8", 1920, 1080, "h264", "西藏卫视藏语频道"],
  ],
  "https://iptv-org.github.io/iptv/countries/tw.m3u": [
    ["CGNTVChinese.tw@SD", "https://d3e05csss9c272.cloudfront.net/out/v1/f0bf71c57581470fb9379f603e8f5d83/CGNWebLiveCN.m3u8", 1920, 1080, "h264"],
    ["BeautifulLifeTV.tw@SD", "https://5ddce30eb4b55.streamlock.net/bltvhd/bltv1/playlist.m3u8", 1280, 720, "h264"],
    ["SupremeMasterTV.tw@SD", "https://lbs-us1.suprememastertv.com/720p.m3u8", 1280, 720, "h264"],
  ],
  "https://iptv-org.github.io/iptv/categories/movies.m3u": [
    ["AndTV.in@International", "https://3f56f997.wurl.com/master/f36d25e7e52f1ba8d7e56eb859c636563214f541/U2Ftc3VuZy1nYl9BbmRUVl9ITFM/playlist.m3u8", 1920, 1080, "h264"],
    ["Aflam.sa@SD", "https://shd-amg-fast.edgenextcdn.net/tx001/playlist.m3u8", 1920, 1080, "h264"],
    ["AlloCine.cm@SD", "https://d1yl6bf4hrzbr0.cloudfront.net/v1/master/3722c60a815c199d9c0ef36c5b73da68a62b09d1/cc-5km3zs4zs9sp0/allo.m3u8", 1920, 1080, "h264"],
    ["AMCThrillers.us@SD", "https://amc-rushbyamc-1-us.vizio.wurl.tv/playlist.m3u8", 1920, 1080, "h264"],
    ["BhojpuriCinema.in@SD", "https://amg01448-samsungin-enterr10bhojpuri-samsungin-ad-fv.amagi.tv/playlist/amg01448-samsungin-enterr10bhojpuri-samsungin/playlist.m3u8", 1280, 720, "h264"],
  ],
  "https://iptv-org.github.io/iptv/categories/classic.m3u": [
    ["3CatPlatsbruts.es@SD", "https://fast-tailor.3catdirectes.cat/v1/channel/ccma-channel2/hls.m3u8", 1920, 1080, "h264"],
    ["RetroCrush.us@SD", "https://linear-899.frequency.stream/dist/cineverse/899/hls/master/playlist.m3u8", 1920, 1080, "h264"],
    ["Smotrim100Klassika.ru@SD", "https://stream.smotrim.ru/hls2/fasttv03/playlist_3.m3u8", 1920, 1080, "h264"],
    ["TheArchive.us@SD", "https://linear-1080.frequency.stream/dist/cineverse/1080/hls/master/playlist.m3u8", 1920, 1080, "h264"],
    ["TheCarolBurnettShow.us@SD", "https://vizioaaaa-carol-burnett-vizio-xam92.amagi.tv/playlist/vizioAAAA-carol-burnett-vizio/playlist.m3u8", 1920, 1080, "h264"],
    ["TheLoop.us@SD", "https://tgn.bozztv.com/watc57/watc57-theloop/watc57-theloop/index.m3u8", 1920, 1080, "h264"],
  ],
  "https://iptv-org.github.io/iptv/categories/documentary.m3u": [
    ["AdventureEarth.de@SD", "https://a57e9c69976649b582a8d7604c00e69a.mediatailor.us-east-1.amazonaws.com/v1/master/44f73ba4d03e9607dcd9bebdcb8494d86964f1d8/RlaxxTV-eu_AdventureEarth/playlist.m3u8", 1920, 1080, "h264"],
    ["AnimalPlanetLatinAmerica.us@HD", "https://cdnbarinas.tvzamora.com/animal_planet/index.m3u8", 1920, 1080, "h264"],
    ["AsharqDocumentary.sa@SD", "https://svs.itworkscdn.net/asharqdocumentarylive/asharqdocumentary.smil/playlist_dvr.m3u8", 1920, 1080, "h264"],
    ["AutenticHistory.de@SD", "https://9e754fa707344ccca6d84955c8fcaf36.mediatailor.us-east-1.amazonaws.com/v1/master/44f73ba4d03e9607dcd9bebdcb8494d86964f1d8/RlaxxTV-eu_AutenticHistory/playlist.m3u8", 1920, 1080, "h264"],
    ["Backstage.us@SD", "https://d2ah48mnofquik.cloudfront.net/Backstage.m3u8", 1920, 1080, "h264"],
  ],
  "https://iptv-org.github.io/iptv/categories/education.m3u": [
    ["AgroTV.tr@SD", "https://agro.fatihdemirsoy.com:8181/memfs/master.m3u8", 1920, 1080, "h264"],
    ["BATVEducationalChannel.us@SD", "https://livestream.telvue.com/billerica2/f7b44cfafd5c52223d5498196c8a2e7b.sdp/playlist.m3u8", 1920, 1080, "h264"],
    ["BemMaisTV.br@HD", "https://video09.logicahost.com.br/bemmaistv01/bemmaistv01/playlist.m3u8", 1920, 1080, "h264"],
    ["CanThoTV2.vn@SD", "https://live.canthotv.vn/cs2/live.stream/playlist.m3u8", 1280, 720, "h264"],
  ],
  "https://iptv-org.github.io/iptv/categories/animation.m3u": [
    ["BotflixKids.us@HD", "https://hls.botflix.tv/kids/index.m3u8", 1920, 1080, "h264"],
    ["BotflixTV.us@HD", "https://hls.botflix.tv/tv/index.m3u8", 1920, 1080, "h264"],
    ["eSportsMaxTV.ve@SD", "https://cdnlive.klicgo.net/esportsmax/live/playlist_dvr.m3u8", 1920, 1080, "h264"],
  ],
  "https://iptv-org.github.io/iptv/categories/sports.m3u": [
    ["5Gold.il@SD", "https://r.il.cdn-redge.media/livehls/oil/freetv/live/sport_5_gold/live.livx/playlist.m3u8", 1920, 1080, "h264"],
    ["5Live.il@SD", "https://r.il.cdn-redge.media/livehls/oil/freetv/live/sport_5_live/live.livx/playlist.m3u8", 1920, 1080, "h264"],
    ["5Max.il@SD", "https://r.il.cdn-redge.media/livehls/oil/freetv/live/sport_5_max/live.livx/playlist.m3u8", 1920, 1080, "h264"],
    ["5Plus.il@SD", "https://r.il.cdn-redge.media/livehls/oil/freetv/live/sport_5_plus/live.livx/playlist.m3u8", 1920, 1080, "h264"],
    ["5Sport4K.il@SD", "https://r.il.cdn-redge.media/livehls/oil/freetv/live/sport_5_4k_avc/live.livx/playlist.m3u8", 1920, 1080, "h264"],
    ["5Stars.il@SD", "https://r.il.cdn-redge.media/livehls/oil/freetv/live/sport_5_starz/live.livx/playlist.m3u8", 1920, 1080, "h264"],
    ["ASpor.tr@SD", "https://rnttwmjcin.turknet.ercdn.net/lcpmvefbyo/aspor/aspor.m3u8", 1920, 1080, "h264"],
    ["ACCDigitalNetwork.us@SD", "https://raycom-accdn-firetv.amagi.tv/playlist.m3u8", 1920, 1080, "h264"],
  ],
  "https://iptv-org.github.io/iptv/categories/travel.m3u": [
    ["ArubaTV.aw@SD", "https://cdn01.setar.aw/Canal49/canal49/playlist.m3u8", 1920, 1080, "h264"],
    ["DiscoverPakistan.pk@SD", "https://livecdn.live247stream.com/discoverpakistan/web/playlist.m3u8", 1920, 1080, "h264"],
    ["DroneTV.us@SD", "https://airvuz-dronetv-1-us.ohlscdn.wurl.tv/playlist.m3u8", 1920, 1080, "h264"],
    ["HTVCTravelandLife.vn@SD", "https://freem3u.xyz/api/live/play.m3u8?vid=133", 1920, 1080, "h264"],
    ["INTRAVEL.nl@Philippines", "https://amg00861-amg00861c10-rakuten-uk-3152.playouts.now.amagi.tv/playlist.m3u8", 1920, 1080, "h264"],
  ],
  "https://iptv-org.github.io/iptv/categories/culture.m3u": [
    ["13C.cl@SD", "https://origin.dpsgo.com/ssai/event/GI-9cp_bT8KcerLpZwkuhw/master.m3u8", 1920, 1080, "h264"],
    ["apartTV.lu@SD", "https://2-fss-2.streamhoster.com/pl_124/206820-4338160-1/playlist.m3u8", 1920, 1080, "h264"],
    ["ATXN3.us@SD", "https://cdn-atxn-01.vos360.video/Content/HLS/Live/channel(c55d1594-ad62-7434-aa17-4d71adb80f99)/index.m3u8", 1920, 1080, "h264"],
    ["BAMTV.be@SD", "https://bamlive.tv/hls/bamtv.m3u8", 1920, 1080, "h264"],
    ["BemMaisTV.br@HD", "https://video09.logicahost.com.br/bemmaistv01/bemmaistv01/playlist.m3u8", 1920, 1080, "h264"],
  ],
  "https://iptv-org.github.io/iptv/categories/music.m3u": [
    ["7XMusic.in@SD", "https://7xshreeshyam.akamaized.net/7XPunjabi/index.m3u8", 1920, 1080, "h264"],
    ["9XJalwa.in@SD", "https://wiselp.wiseplayout.com/9X_Jalwa/master.m3u8", 1920, 1080, "h264"],
    ["9XJhakaas.in@SD", "https://amg01281-9xmediapvtltd-9xjhakaas-samsungin-ci2cs.amagi.tv/playlist/amg01281-9xmediapvtltd-9xjhakaas-samsungin/playlist.m3u8", 1920, 1080, "h264"],
    ["9XTashan.in@SD", "https://amg01281-9xmediapvtltd-9xtashan-samsungin-xz1sd.amagi.tv/playlist/amg01281-9xmediapvtltd-9xtashan-samsungin/playlist.m3u8", 1920, 1080, "h264"],
    ["9XM.in@SD", "https://wiselp.wiseplayout.com/9XM/master.m3u8", 1920, 1080, "h264"],
    ["13Festival.cl@SD", "https://origin.dpsgo.com/ssai/event/Nftd0fM2SXasfDlRphvUsg/master.m3u8", 1920, 1080, "h264"],
  ],
};

export function getVerifiedIptvChannels(sourceUrl: URL): readonly VerifiedIptvChannel[] | undefined {
  return VERIFIED_IPTV_CHANNELS[`${sourceUrl.origin}${sourceUrl.pathname}`];
}
