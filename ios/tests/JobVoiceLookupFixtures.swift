import Foundation

// This executable exercises the deterministic local lookup without calling a
// microphone or using data from production jobs.
@main
enum JobVoiceLookupFixtures {
    static func main() {
        let first = JobVoiceRecord(id: "a", jobNumber: "12345-01", arrivalDate: "2026-12-04",
                                   cylinderType: "Stick", unit: "UNIT-01", serial: "SER-A", customer: "Training Company")
        let second = JobVoiceRecord(id: "b", jobNumber: "12345-02", arrivalDate: "2026-12-05",
                                    cylinderType: "Bucket", unit: "UNIT-01", serial: "SER-B")
        let revision = JobVoiceRecord(id: "c", jobNumber: "12345-01", arrivalDate: "2026-12-06",
                                      cylinderType: "Stick", unit: "UNIT-01", serial: "SER-A")
        let sparse = JobVoiceRecord(id: "d", jobNumber: "54321")
        let answers = [first, second, sparse]

        assert(JobVoiceQuery.answer("When did job 12345-01 arrive?", from: answers).contains("2026-12-04"))
        assert(JobVoiceQuery.answer("what type of cylinder is one two three four five dash zero one?", from: answers).contains("Stick"))
        assert(JobVoiceQuery.answer("When did the cylinder come in?", from: answers, selectedID: "a").contains("2026-12-04"))
        assert(JobVoiceQuery.answer("serial number of job 12345", from: answers).contains("multiple saved cylinder records"))
        assert(JobVoiceQuery.answer("serial number of job 12345", from: answers, selectedID: "b").contains("SER-B"))
        assert(JobVoiceQuery.answer("when was job 54321 received?", from: answers, selectedID: "a").contains("No arrival date"))
        assert(JobVoiceQuery.answer("when was job 99999 received?", from: answers).contains("couldn’t find"))
        assert(JobVoiceQuery.answer("Read me job 12345 and 54321", from: answers).contains("one job at a time"))
        assert(JobVoiceQuery.answer("arrival date of job 12345-01", from: [first, revision]).contains("disagree"))
        assert(JobVoiceQuery.answer("who is the customer on 12,345-01?", from: answers).contains("Training Company"))
        assert(JobVoiceQuery.answer("what unit?", from: answers).contains("Which job?"))
        assert(!JobVoiceQuery.answer("give me a summary of job 12345-01", from: answers).contains("SER-A"))
        assert(JobVoiceQuery.answer("what torque is job 12345-01?", from: answers).contains("Which detail"))

        assert(JobVoiceQuery.actionJobNumber("open job 11111", from: answers, selectedID: nil) == "11111")
        assert(JobVoiceQuery.actionJobNumber("start one two three four five dash zero two", from: answers, selectedID: nil) == "12345-02")
        assert(JobVoiceQuery.actionJobNumber("use report", from: answers, selectedID: "b") == "12345-02")
        assert(JobVoiceQuery.actionJobNumber("open job 1234", from: answers, selectedID: "a") == nil)
        assert(JobVoiceQuery.actionJobNumber("open 12345 and 54321", from: answers, selectedID: "a") == nil)
        assert(JobVoiceQuery.actionJobNumber("open equipment 3m12345", from: [], selectedID: nil) == nil)
        assert(JobVoiceQuery.actionJobNumber("open part number 33333", from: [], selectedID: nil) == nil)
        assert(JobVoiceQuery.hasSavedReport(for: "12345", in: answers))
        assert(!JobVoiceQuery.hasSavedReport(for: "11111", in: answers))
        print("CylinderIQ voice lookup fixtures passed")
    }
}
