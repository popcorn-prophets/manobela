package expo.modules.driverinference

import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class InferenceOptions : Record {
  /** "cpu" or "gpu" */
  @Field
  val faceDelegate: String = "cpu"

  @Field
  val faceFps: Double = 15.0

  @Field
  val objectFps: Double = 3.0
}
