// У рекламного монтажа есть титры, у чистой записи и у немого фрагмента — нет.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
const font = process.env.NEON_PROMO_FONT || '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
if (!existsSync(font)) throw Error('Укажите TTF с кириллицей в NEON_PROMO_FONT')
const ffmpeg = (...args) =>
  execFileSync('ffmpeg', ['-hide_banner', '-v', 'error', '-y', '-filter_complex_threads', '1', ...args], {
    stdio: 'inherit',
  })
for (const mobile of [false, true]) {
  const mode = mobile ? 'portrait' : 'video'
  const clips = [mobile ? 'portrait' : 'gameplay', mode + '-161', mode + '-241']
  const inputs = clips.flatMap((name) => ['-i', 'promo/' + name + '.mp4'])
  const labels = ['Неоновый заезд', '500 трасс', 'Обгони свой призрак']
  const graph =
    labels
      .map((text, i) => {
        const label =
          "drawtext=fontfile='" +
          font.replaceAll('\\\\', '/').replaceAll(':', '\\\\:') +
          "':text='" +
          text +
          "':fontcolor=white:fontsize=" +
          (mobile ? 40 : 48) +
          ":x=(w-text_w)/2:y=h*0.27:box=1:boxborderw=14:boxcolor=0x160D3B@0.84:enable='between(t,0.2,2.4)'"
        return (
          '[' +
          i +
          ':v]trim=end_frame=100,setpts=PTS-STARTPTS,' +
          label +
          '[v' +
          i +
          '];[' +
          i +
          ':a]atrim=end=4,asetpts=PTS-STARTPTS,afade=in:st=0:d=0.1,afade=out:st=3.76:d=0.24[a' +
          i +
          '];'
        )
      })
      .join('') + '[v0][a0][v1][a1][v2][a2]concat=n=3:v=1:a=1[out][music]'
  ffmpeg(
    ...inputs,
    '-filter_complex',
    graph,
    '-map',
    '[out]',
    '-map',
    '[music]',
    '-r',
    '25',
    '-c:v',
    'libx264',
    '-threads',
    '2',
    '-crf',
    '21',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '96k',
    '-movflags',
    '+faststart',
    mobile ? 'promo/ad-tall.mp4' : 'promo/ad-wide.mp4'
  )
}
ffmpeg(
  '-i',
  'promo/gameplay.mp4',
  '-t',
  '11',
  '-an',
  '-c:v',
  'libx264',
  '-threads',
  '2',
  '-crf',
  '23',
  '-pix_fmt',
  'yuv420p',
  '-movflags',
  '+faststart',
  'promo/highlight.mp4'
)
