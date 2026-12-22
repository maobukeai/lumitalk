/** Continuous 16 kHz to 24 kHz conversion across microphone packets. */
export class RealtimePcmUpsampler {
  private previous: number | undefined;
  private offset = 0;

  convert(samples: Int16Array): Int16Array {
    const output = new Int16Array(Math.ceil(samples.length * 1.5));
    let length = 0;
    for (const sample of samples) {
      if (this.previous === undefined) {
        output[length++] = sample;
        this.offset = 2;
      } else {
        while (this.offset <= 3) {
          output[length++] = Math.round(this.previous + (sample - this.previous) * this.offset / 3);
          this.offset += 2;
        }
        this.offset -= 3;
      }
      this.previous = sample;
    }
    return output.subarray(0, length);
  }
}
